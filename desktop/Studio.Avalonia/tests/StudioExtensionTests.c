// Exercise WebKit's request objects without a GUI or any network requests.
// cc -std=c11 -o /tmp/studio-test StudioExtensionTests.c $(pkg-config --cflags --libs webkit2gtk-web-extension-4.1)
#include "../Linux/StudioExtension.c"

#define TEST_SECRET "abcdefghijklmnopqrstuvwxyz0123456789ABCDE-_"
#define ORIGIN "http://127.0.0.1:4321"

static void check_request(Engine *engine, const char *url, gboolean redirected, gboolean allow)
{
    WebKitURIRequest *request = webkit_uri_request_new(url);
    SoupMessageHeaders *headers = webkit_uri_request_get_http_headers(request);
    if (headers) soup_message_headers_append(headers, "x-studio-desktop", "untrusted");
    WebKitURIResponse *response = redirected ? g_object_new(WEBKIT_TYPE_URI_RESPONSE, NULL) : NULL;
    g_assert_cmpint(send_request(NULL, request, response, engine), ==, !allow);
    if (headers)
        g_assert_cmpstr(soup_message_headers_get_list(headers, HEADER), ==, allow ? TEST_SECRET : NULL);
    g_clear_object(&response);
    g_object_unref(request);
}

int main(void)
{
    Engine valid = read_engine(ORIGIN "\n" TEST_SECRET);
    check_request(&valid, ORIGIN "/", FALSE, TRUE);
    check_request(&valid, ORIGIN "/assets/worker.js", FALSE, TRUE);
    check_request(&valid, ORIGIN "/api/session", FALSE, TRUE);
    check_request(&valid, ORIGIN "/", TRUE, FALSE);
    check_request(&valid, ORIGIN "0/", FALSE, FALSE);
    check_request(&valid, ORIGIN "@example.org/", FALSE, FALSE);
    check_request(&valid, "http://localhost:4321/", FALSE, FALSE);
    check_request(&valid, "https://127.0.0.1:4321/", FALSE, FALSE);
    check_request(&valid, "file:///etc/hosts", FALSE, FALSE);

    const char *invalid[] = {
        NULL, "", ORIGIN, ORIGIN "\n", ORIGIN "\n" TEST_SECRET "\n",
        ORIGIN "/\n" TEST_SECRET, ORIGIN "\na",
        ORIGIN "\nabcdefghijklmnopqrstuvwxyz0123456789ABCDE+_",
        "http://example.org:4321\n" TEST_SECRET, LOOPBACK "1023\n" TEST_SECRET,
        LOOPBACK "65536\n" TEST_SECRET, LOOPBACK "04321\n" TEST_SECRET, LOOPBACK "4x21\n" TEST_SECRET
    };
    for (size_t i = 0; i < G_N_ELEMENTS(invalid); ++i) {
        Engine engine = read_engine(invalid[i]);
        g_assert_cmpstr(engine.prefix, ==, "");
        check_request(&engine, ORIGIN "/", FALSE, FALSE);
    }
    return 0;
}
