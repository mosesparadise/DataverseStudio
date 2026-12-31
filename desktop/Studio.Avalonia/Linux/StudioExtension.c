// Loaded by the WebKitGTK web process. The native host supplies one GVariant
// string via webkit_web_context_set_web_extensions_initialization_user_data.
#include <gmodule.h>
#include <string.h>
#include <webkit2/webkit-web-extension.h>

#define LOOPBACK "http://127.0.0.1:"
#define HEADER "X-Studio-Desktop"

typedef struct {
    char prefix[sizeof(LOOPBACK "65535/")];
    char secret[44];
} Engine;

static Engine read_engine(const char *value)
{
    Engine engine = {0};
    if (!value || !g_str_has_prefix(value, LOOPBACK)) return engine;

    const char *digits = value + strlen(LOOPBACK);
    const char *separator = strchr(digits, '\n');
    if (!separator || separator - digits < 4 || separator - digits > 5 || *digits == '0')
        return engine;

    unsigned port = 0;
    for (const char *p = digits; p < separator; ++p) {
        if (!g_ascii_isdigit(*p)) return engine;
        port = port * 10 + (*p - '0');
    }
    if (port < 1024 || port > 65535) return engine;

    const char *secret = separator + 1;
    if (strlen(secret) != sizeof(engine.secret) - 1) return engine;
    for (const char *p = secret; *p; ++p)
        if (!g_ascii_isalnum(*p) && *p != '-' && *p != '_') return engine;

    // The slash ends the authority, excluding longer ports and userinfo.
    memcpy(engine.prefix, value, separator - value);
    engine.prefix[separator - value] = '/';
    memcpy(engine.secret, secret, sizeof(engine.secret));
    return engine;
}

static gboolean send_request(WebKitWebPage *page, WebKitURIRequest *request,
                             WebKitURIResponse *redirect, gpointer data)
{
    (void)page;
    const Engine *engine = data;
    const char *uri = webkit_uri_request_get_uri(request);
    SoupMessageHeaders *headers = webkit_uri_request_get_http_headers(request);
    if (!headers) return TRUE;

    // WebKit emits this signal again on redirects. The engine never redirects.
    soup_message_headers_remove(headers, HEADER);
    if (redirect || !engine->prefix[0] || !uri || !g_str_has_prefix(uri, engine->prefix))
        return TRUE; // Cancel, including when initialization failed.

    soup_message_headers_replace(headers, HEADER, engine->secret);
    return FALSE;
}

static void free_engine(gpointer data, GClosure *closure)
{
    (void)closure;
    g_free(data);
}

static void page_created(WebKitWebExtension *extension, WebKitWebPage *page, gpointer data)
{
    (void)extension;
    Engine *engine = g_new(Engine, 1);
    *engine = *(const Engine *)data;
    g_signal_connect_data(page, "send-request", G_CALLBACK(send_request), engine, free_engine, 0);
}

G_MODULE_EXPORT void webkit_web_extension_initialize_with_user_data(
    WebKitWebExtension *extension, const GVariant *user_data)
{
    GVariant *variant = (GVariant *)user_data;
    const char *value = variant && g_variant_is_of_type(variant, G_VARIANT_TYPE_STRING)
        ? g_variant_get_string(variant, NULL) : NULL;
    Engine *engine = g_new(Engine, 1);
    *engine = read_engine(value);
    g_signal_connect_data(extension, "page-created", G_CALLBACK(page_created), engine, free_engine, 0);
}
