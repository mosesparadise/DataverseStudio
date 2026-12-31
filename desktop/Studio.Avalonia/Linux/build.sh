#!/bin/sh
set -eu
out=${1:?Pass the Avalonia publish directory}
mkdir -p "$out/web-extensions"

compile() {
    # pkg-config supplies separate include, linker and library arguments.
    cc -std=c11 -O2 -Wall -Wextra -Werror -fPIC -shared -Wl,-z,defs,-z,relro,-z,now \
       -o "$1" "$2" $(pkg-config --cflags --libs "$3")
}
compile "$out/libStudioWebKit.so" StudioWebKit.c webkit2gtk-4.1
compile "$out/web-extensions/libStudioExtension.so" StudioExtension.c webkit2gtk-web-extension-4.1
