#!/bin/sh
# Installs only the pinned user-scoped runtime. Run from a trusted checkout.
set -eu
umask 077
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] || { echo 'Requires Linux x86_64.' >&2; exit 1; }
opt="$HOME/.local/opt"
jre="$opt/signalbot-jre-25.0.5.1"
cli="$opt/signal-cli-0.14.10-jvm"
install -d "$opt"
if [ ! -x "$jre/bin/java" ] || [ ! -x "$cli/bin/signal-cli" ]; then
  [ ! -e "$jre" ] && [ ! -e "$cli" ] || { echo 'Unexpected partial runtime installation.' >&2; exit 1; }
  t=$(mktemp -d "$opt/.signalbot-install.XXXXXXXX")
  trap 'rm -rf -- "$t"' EXIT
  j=OpenJDK25U-jre_x64_linux_hotspot_25.0.5.1_2.tar.gz
  s=signal-cli-0.14.10.tar.gz
  curl -fLSs --retry 2 --proto '=https' -o "$t/$j" "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/$j"
  curl -fLSs --retry 2 --proto '=https' -o "$t/$s" "https://github.com/AsamK/signal-cli/releases/download/v0.14.10/$s"
  (cd "$t"; printf '%s  %s\n' 2edef9e4f81ec5ee426d023336d4cfbd7b4644e99884e7a73a6a867b70b17acf "$j" 706a57d9faae7525cf732936efdabf210146e3c83f9e8ae7e4e62f5946121c33 "$s" | sha256sum -c -)
  mkdir "$t/jre" "$t/cli"
  tar -xzf "$t/$j" --no-same-owner --strip-components=1 -C "$t/jre"
  tar -xzf "$t/$s" --no-same-owner --strip-components=1 -C "$t/cli"
  JAVA_HOME="$t/jre" "$t/cli/bin/signal-cli" --version
  mv "$t/jre" "$jre"
  mv "$t/cli" "$cli"
fi
JAVA_HOME="$jre" "$cli/bin/signal-cli" --version
