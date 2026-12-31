// All calls and notifications run on Avalonia's UI thread. The host pumps the
// default GLib context and reparents the GtkPlug XID into NativeControlHost.
#include <gtk/gtkx.h>
#include <gdk/gdkx.h>
#include <math.h>
#include <string.h>
#include <webkit2/webkit2.h>

enum { READY = 1, FAILED, ZOOM_IN, ZOOM_OUT, ZOOM_RESET };

typedef struct {
    GtkWidget *plug;
    WebKitWebView *view;
    WebKitWebContext *context;
    char *root;
    void (*notify)(int);
    gboolean ready, failed, accepted;
} Studio;

static gboolean at_root(const Studio *studio, const char *uri)
{
    if (!uri || !g_str_has_prefix(uri, studio->root)) return FALSE;
    const char suffix = uri[strlen(studio->root)];
    return suffix == '\0' || suffix == '#';
}

static void fail(Studio *studio)
{
    if (studio->failed) return;
    studio->failed = TRUE;
    gtk_widget_hide(GTK_WIDGET(studio->view));
    studio->notify(FAILED);
}

static gboolean decide(WebKitWebView *view, WebKitPolicyDecision *decision,
                       WebKitPolicyDecisionType type, Studio *studio)
{
    (void)view;
    if (!studio->failed && type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
        WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(
            WEBKIT_NAVIGATION_POLICY_DECISION(decision));
        WebKitURIRequest *request = webkit_navigation_action_get_request(action);
        if (at_root(studio, webkit_uri_request_get_uri(request)) &&
            g_strcmp0(webkit_uri_request_get_http_method(request), "GET") == 0 &&
            !webkit_navigation_action_is_redirect(action)) {
            webkit_policy_decision_use(decision);
            return TRUE;
        }
    }
    if (!studio->failed && type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) {
        WebKitResponsePolicyDecision *policy = WEBKIT_RESPONSE_POLICY_DECISION(decision);
        if (!webkit_response_policy_decision_is_main_frame_main_resource(policy))
            return FALSE; // The web extension also restricts every subresource.
        WebKitURIResponse *response = webkit_response_policy_decision_get_response(policy);
        studio->accepted = at_root(studio, webkit_uri_response_get_uri(response)) &&
            webkit_uri_response_get_status_code(response) == 200 &&
            g_strcmp0(webkit_uri_response_get_mime_type(response), "text/html") == 0;
        if (studio->accepted) webkit_policy_decision_use(decision);
        else {
            webkit_policy_decision_ignore(decision);
            fail(studio);
        }
        return TRUE;
    }
    // Includes all new windows, external schemes and non-root navigations.
    webkit_policy_decision_ignore(decision);
    return TRUE;
}

static void changed(WebKitWebView *view, WebKitLoadEvent event, Studio *studio)
{
    if (studio->failed) return;
    if (event == WEBKIT_LOAD_STARTED) studio->accepted = FALSE;
    if (event != WEBKIT_LOAD_FINISHED) return;
    if (!studio->accepted || !at_root(studio, webkit_web_view_get_uri(view))) {
        fail(studio);
    } else if (!studio->ready) {
        studio->ready = TRUE;
        studio->notify(READY);
    }
}

static gboolean load_failed(WebKitWebView *view, WebKitLoadEvent event,
                            const char *uri, GError *error, Studio *studio)
{
    (void)view; (void)event; (void)uri; (void)error;
    fail(studio);
    return TRUE; // Suppress the default error document.
}

static void terminated(WebKitWebView *view, WebKitWebProcessTerminationReason reason,
                       Studio *studio)
{
    (void)view; (void)reason;
    fail(studio);
}

static gboolean deny_permission(WebKitWebView *view, WebKitPermissionRequest *request,
                               gpointer data)
{
    (void)view; (void)data;
    webkit_permission_request_deny(request);
    return TRUE;
}

static gboolean deny_auth(WebKitWebView *view, WebKitAuthenticationRequest *request,
                         gpointer data)
{
    (void)view; (void)data;
    webkit_authentication_request_cancel(request);
    return TRUE;
}

static gboolean deny_chooser(WebKitWebView *view, WebKitFileChooserRequest *request,
                            gpointer data)
{
    (void)view; (void)data;
    webkit_file_chooser_request_cancel(request);
    return TRUE;
}

static void deny_download(WebKitWebContext *context, WebKitDownload *download, gpointer data)
{
    (void)context; (void)data;
    webkit_download_cancel(download);
}

static gboolean key_pressed(GtkWidget *widget, GdkEventKey *key, Studio *studio)
{
    (void)widget;
    if (studio->failed || !(key->state & GDK_CONTROL_MASK)) return FALSE;
    switch (key->keyval) {
        case GDK_KEY_plus: case GDK_KEY_equal: case GDK_KEY_KP_Add:
            studio->notify(ZOOM_IN); break;
        case GDK_KEY_minus: case GDK_KEY_KP_Subtract:
            studio->notify(ZOOM_OUT); break;
        case GDK_KEY_0: case GDK_KEY_KP_0:
            studio->notify(ZOOM_RESET); break;
        default: return FALSE;
    }
    return TRUE;
}

static gboolean focus_view(GtkWidget *widget, GdkEventButton *button, Studio *studio)
{
    // NativeControlHost reparents the X window without a GtkSocket.
    gdk_window_focus(gtk_widget_get_window(studio->plug), button->time);
    gtk_widget_grab_focus(widget);
    return FALSE;
}

// If the parent is removed first, X11 destroys the child without warning GTK.
// Catch that event before GTK tries to update properties on a stale XID.
static GdkFilterReturn parent_closed(GdkXEvent *raw, GdkEvent *event, gpointer data)
{
    (void)event;
    Studio *studio = data;
    XEvent *x = raw;
    if (x->type != DestroyNotify ||
        x->xdestroywindow.window != gtk_plug_get_id(GTK_PLUG(studio->plug)))
        return GDK_FILTER_CONTINUE;

    gboolean report = !studio->failed;
    studio->failed = TRUE;
    gdk_window_remove_filter(gtk_widget_get_window(studio->plug), parent_closed, studio);
    GdkDisplay *display = gtk_widget_get_display(studio->plug);
    gdk_x11_display_error_trap_push(display);
    gtk_widget_destroy(studio->plug);
    gdk_x11_display_error_trap_pop_ignored(display);
    if (report) studio->notify(FAILED);
    return GDK_FILTER_REMOVE;
}

G_MODULE_EXPORT void *studio_create(const char *origin, const char *secret,
                                    const char *extensions, void (*notify)(int))
{
    const char prefix[] = "http://127.0.0.1:";
    if (!notify || !extensions || !g_path_is_absolute(extensions) ||
        !g_file_test(extensions, G_FILE_TEST_IS_DIR) || !origin ||
        !g_str_has_prefix(origin, prefix) || !secret || strlen(secret) != 43)
        return NULL;
    const char *digits = origin + strlen(prefix);
    guint64 port;
    if (*digits == '0' || !g_ascii_string_to_unsigned(digits, 10, 1024, 65535, &port, NULL))
        return NULL;
    for (const char *p = secret; *p; ++p)
        if (!g_ascii_isalnum(*p) && *p != '-' && *p != '_') return NULL;

    gdk_set_allowed_backends("x11");
    if (!gtk_init_check(NULL, NULL) || !GDK_IS_X11_DISPLAY(gdk_display_get_default()))
        return NULL;
    WebKitWebContext *context = webkit_web_context_new_ephemeral();
    webkit_web_context_set_sandbox_enabled(context, TRUE);
    if (!webkit_web_context_get_sandbox_enabled(context)) {
        g_object_unref(context);
        return NULL;
    }
    webkit_website_data_manager_set_network_proxy_settings(
        webkit_web_context_get_website_data_manager(context), WEBKIT_NETWORK_PROXY_MODE_NO_PROXY, NULL);
    webkit_web_context_add_path_to_sandbox(context, extensions, TRUE);
    webkit_web_context_set_web_extensions_directory(context, extensions);
    GVariant *config = g_variant_ref_sink(g_variant_new_take_string(
        g_strconcat(origin, "\n", secret, NULL)));
    webkit_web_context_set_web_extensions_initialization_user_data(context, config);
    g_variant_unref(config);

    Studio *studio = g_new0(Studio, 1);
    studio->context = context;
    studio->root = g_strconcat(origin, "/", NULL);
    studio->notify = notify;
    studio->plug = g_object_ref_sink(gtk_plug_new(0));
    WebKitWebView *view = WEBKIT_WEB_VIEW(webkit_web_view_new_with_context(context));
    studio->view = g_object_ref_sink(view);
    WebKitSettings *settings = webkit_web_view_get_settings(view);
    webkit_settings_set_enable_developer_extras(settings, FALSE);
    webkit_settings_set_javascript_can_open_windows_automatically(settings, FALSE);
    webkit_settings_set_allow_modal_dialogs(settings, FALSE);
    webkit_settings_set_enable_fullscreen(settings, FALSE);
    gtk_drag_dest_unset(GTK_WIDGET(view));

    g_signal_connect(context, "download-started", G_CALLBACK(deny_download), studio);
    g_signal_connect(view, "decide-policy", G_CALLBACK(decide), studio);
    g_signal_connect(view, "load-changed", G_CALLBACK(changed), studio);
    g_signal_connect(view, "load-failed", G_CALLBACK(load_failed), studio);
    g_signal_connect(view, "web-process-terminated", G_CALLBACK(terminated), studio);
    g_signal_connect(view, "permission-request", G_CALLBACK(deny_permission), studio);
    g_signal_connect(view, "authenticate", G_CALLBACK(deny_auth), studio);
    g_signal_connect(view, "run-file-chooser", G_CALLBACK(deny_chooser), studio);
    g_signal_connect(view, "script-dialog", G_CALLBACK(gtk_true), studio);
    g_signal_connect(view, "context-menu", G_CALLBACK(gtk_true), studio);
    g_signal_connect(view, "button-press-event", G_CALLBACK(focus_view), studio);
    g_signal_connect(view, "key-press-event", G_CALLBACK(key_pressed), studio);

    gtk_container_add(GTK_CONTAINER(studio->plug), GTK_WIDGET(view));
    gtk_widget_realize(studio->plug);
    gdk_window_set_override_redirect(gtk_widget_get_window(studio->plug), TRUE);
    gdk_window_add_filter(gtk_widget_get_window(studio->plug), parent_closed, studio);
    gtk_widget_show_all(studio->plug);
    gtk_widget_grab_focus(GTK_WIDGET(view));
    gdk_display_flush(gtk_widget_get_display(studio->plug));
    webkit_web_view_load_uri(view, studio->root);
    return studio;
}

G_MODULE_EXPORT unsigned long studio_xid(void *handle)
{
    Studio *studio = handle;
    if (!studio || !gtk_widget_get_realized(studio->plug)) return 0;
    return gtk_plug_get_id(GTK_PLUG(studio->plug));
}

G_MODULE_EXPORT void studio_zoom(void *handle, double zoom)
{
    Studio *studio = handle;
    if (studio && !studio->failed && isfinite(zoom))
        webkit_web_view_set_zoom_level(studio->view, CLAMP(zoom, 0.5, 3.0));
}

G_MODULE_EXPORT void studio_focus(void *handle)
{
    Studio *studio = handle;
    if (studio && !studio->failed && gtk_widget_get_mapped(studio->plug)) {
        gdk_window_focus(gtk_widget_get_window(studio->plug), GDK_CURRENT_TIME);
        gtk_widget_grab_focus(GTK_WIDGET(studio->view));
    }
}

G_MODULE_EXPORT void studio_destroy(void *handle)
{
    Studio *studio = handle;
    if (!studio) return;
    // Disconnect before stopping the load, which can synchronously emit failure.
    g_signal_handlers_disconnect_by_data(studio->view, studio);
    g_signal_handlers_disconnect_by_data(studio->context, studio);
    // X11 destroys children with their parent. Avalonia's separate connection
    // can have removed the XID before GTK unmaps it during this same close.
    GdkDisplay *display = gtk_widget_get_display(studio->plug);
    gdk_x11_display_error_trap_push(display);
    if (gtk_widget_get_realized(studio->plug)) {
        gdk_window_remove_filter(gtk_widget_get_window(studio->plug), parent_closed, studio);
        webkit_web_view_stop_loading(studio->view);
    }
    gtk_widget_destroy(studio->plug);
    g_object_unref(studio->view);
    g_object_unref(studio->plug);
    gdk_x11_display_error_trap_pop_ignored(display);
    g_object_unref(studio->context);
    g_free(studio->root);
    g_free(studio);
}
