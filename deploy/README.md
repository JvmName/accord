# Deploying to a VPS

One Ubuntu 26.04 VPS runs the API (`api.rdk.d5a.dev`) and the web client (`rdk.d5a.dev`) with Docker Compose and Caddy (TLS). The app is live about a month a year, so the box is built from this directory each season and thrown away afterwards. GitHub Actions does the deploys.

## One-time setup

1. Fill in `ansible/vars.yml` (ACME email and the two public SSH keys) and commit it.
2. GitHub: create the environment `production` (add a required reviewer if you want an approval before deploys) with the secret `DEPLOY_SSH_KEY`, the private half of `deploy_ssh_public_key`.
3. Porkbun: add a `CNAME` record `api.rdk.d5a.dev` -> `rdk.d5a.dev`. It never changes.

## Each season

1. **Create the VPS** (Ubuntu 26.04) in OVH with your own SSH key. Note its IP.
2. **DNS:** point the `A` record for `rdk.d5a.dev` at the IP (TTL 300). The CNAME follows it.
3. **Provision** from your laptop (needs `ansible`):
   ```bash
   ansible-playbook -i <ip>, -u ubuntu -e @ansible/vars.yml ansible/site.yml
   ```
   It installs Docker, allows SSH keys only, sets up the firewall, `fail2ban`, automatic security updates, the `deploy` user, and a nightly database backup.
4. **GitHub:** set the repository variables `VPS_HOST` (the IP) and `VPS_KNOWN_HOSTS` (the output of `ssh-keyscan <ip>`; compare its fingerprint with the OVH console), and `VPS_USER` if it is not `deploy`. Deploys run only while `VPS_HOST` is set. It must be a repository variable, not an environment one.
5. **Deploy:** bump the version in `server/package.json` (API) and `app/gradle.properties` (web client) on `main`.
6. **Monitor:** one-minute checks (UptimeRobot or similar) on `https://api.rdk.d5a.dev/system/healthCheck` and `https://rdk.d5a.dev`, alerting by email or SMS. The health check answers 503 when the worker is not connected.
7. **Try a client:** `./gradlew :shared:run -Paccord.baseUrl=https://api.rdk.d5a.dev`

## First run on a real box

Not done yet, since no VPS has existed:

- The playbook runs cleanly, and Caddy gets both certificates.
- `sudo sshd -T | grep -E 'passwordauthentication|permitrootlogin'` shows `no` for both, and `sudo fail2ban-client status sshd` shows the jail running.
- Both deploy workflows run (API image, web client rsync) and the web client loads.
- `/system/healthCheck` is 200, becomes 503 when the worker is killed, and the uptime monitor alerts.
- A real client works against it over HTTP and WebSocket: JVM, Android and the wasm web client.
- The container refuses to start when a required setting is invalid (for example `PORT=abc`).

## On the box (`/srv/accord`)

```bash
docker compose ps
docker compose logs -f api      # web process and worker
docker compose logs caddy
```

- Roll the API back: set `API_TAG` in `.env` to an older version, then `docker compose up -d`.
- Roll the web client back: `ln -sfn /srv/web/releases/<older> /srv/web/current`.

## Notes

- The nightly copy in `/srv/accord/backups` (7 days) is lost with the VPS. Use OVH snapshots, and copy it elsewhere before cancelling. The database starts empty each season.
- Outside the season, installed apps and the web client cannot connect.
- The playbook and the deploy workflows have not run against a real VPS.
