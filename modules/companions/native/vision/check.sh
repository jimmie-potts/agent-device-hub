#!/bin/sh
# Compile and run only pure synthetic checks. Never invoke the camera executable.
set -eu
native_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
: "${1:?Pass a private build directory outside source}"
mkdir -p "$1"
c++ -std=c++20 -Wall -Wextra -Werror "$native_dir/test.cpp" -o "$1/vision-test"
"$1/vision-test"
python3 "$native_dir/lease_test.py" "$1/vision-test"
if [ "$(uname -s)" = Darwin ]; then
  xcrun clang++ -std=c++20 -fobjc-arc -framework CoreGraphics -fblocks -Wall -Wextra -Werror -mmacosx-version-min=14.2 \
    -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework Foundation -framework Vision \
    -Wl,-sectcreate,__TEXT,__info_plist,"$native_dir/Info.plist" "$native_dir/mac.mm" -o "$1/bunny-visual-mac"
fi
