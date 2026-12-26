# The disk arrives owned by root. After this nothing runs as root, or can become it.
set -e
mkdir -p /data/home /data/launchpad /data/apps
chown launchpad:launchpad /data /data/home /data/launchpad /data/apps
chmod 700 /data/home /data/launchpad
exec setpriv --reuid=launchpad --regid=launchpad --init-groups --no-new-privs --bounding-set=-all node --disable-warning=ExperimentalWarning server/index.ts
