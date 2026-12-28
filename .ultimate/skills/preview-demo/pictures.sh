#!/bin/bash
# Take pictures of this checkout's bld screens on a made-up cockpit, at 1440, 768 and 390 pixels wide.
# Usage: pictures.sh <new or empty output folder> [address...]   without an address, every main page
# It runs in a namespace without this machine's homes, sockets, processes and network. Only the output folder is
# writable; everything else it makes is in memory and gone when it ends.
set -euo pipefail
umask 077
out=${1:?Usage: pictures.sh <new or empty output folder> [address...]}
shift
root=$(git -C "$(dirname "$(readlink -f "$0")")" rev-parse --show-toplevel)
[ -d "$root/node_modules" ] || { echo "Run pnpm install --frozen-lockfile in $root first" >&2; exit 1; }
mkdir -p "$out"
out=$(readlink -e "$out")
[ -z "$(ls -A "$out")" ] || { echo "Name a new or empty folder: $out has files" >&2; exit 1; }

# An open folder of the caller would be a way out. Bash may be reading this script from 255, so bwrap's line closes that one.
for fd in /proc/self/fd/*; do
  fd=${fd##*/}
  [ "$fd" -le 2 ] || [ "$fd" -eq 255 ] || exec {fd}>&-
done
exec 9< <(echo "you:x:$(id -u):$(id -g)::/tmp/home:/bin/bash")
exec bwrap --unshare-all --die-with-parent --new-session --hostname demo --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/sbin /sbin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/alternatives /etc/alternatives \
  --ro-bind-data 9 /etc/passwd --proc /proc --dev /dev --tmpfs /tmp --dir /tmp/home \
  --ro-bind "$(node -p process.execPath)" /node/bin/node --overlay-src "$root" --tmp-overlay /checkout --bind "$out" /pictures \
  --ro-bind-try "$HOME/.cache/ms-playwright" /tmp/home/.cache/ms-playwright \
  --remount-ro / --chdir /checkout --setenv HOME /tmp/home --setenv PATH /tmp/refused:/node/bin:/usr/bin \
  /bin/bash -c '
    mkdir /tmp/refused
    for name in systemctl systemd-run ssh tmux; do
      printf "#!/bin/sh\necho \"%s \$*\" >>/tmp/refused.log\nexit 5\n" "$name" >"/tmp/refused/$name"
      chmod 700 "/tmp/refused/$name"
    done
    status=0
    PICTURES=$(node -p "JSON.stringify(process.argv.slice(1))" -- "$@") \
      node node_modules/vitest/vitest.mjs run --config .ultimate/skills/preview-demo/pictures.config.ts || status=$?
    if [ -s /tmp/refused.log ]; then echo "Refused, never run:"; cat /tmp/refused.log; fi
    exit "$status"
  ' pictures "$@" </dev/null 255>&-
