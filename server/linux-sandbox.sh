# Run once as root: what the sandbox needs on Ubuntu and Debian. CI runs this same file.
# Ubuntu 24.04 stops bubblewrap from working until its AppArmor profile is loaded; later versions load it themselves.
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -yqq bubblewrap apparmor-profiles
from=/usr/share/apparmor/extra-profiles/bwrap-userns-restrict
to=/etc/apparmor.d/bwrap-userns-restrict
if [ -f "$from" ] && [ ! -e "$to" ]; then
  install -m 0644 "$from" "$to"
  apparmor_parser -r "$to"
fi
