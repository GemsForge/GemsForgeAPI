# Host Gem Life on its server

**What this is:** how the Gem Life API runs on an always-on Oracle Cloud server, and how to set it up, release to it, back it up and restore it ([#581](https://github.com/GemsForge/GemsForgeAPI/issues/581), [#802](https://github.com/GemsForge/GemsForgeAPI/issues/802)).

**Status (26 Dec 2026):** the scripts are ready and rehearsed in CI on synthetic data. No server exists yet.

## How it fits together

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: How a request reaches Gem Life
%% caption: The server opens the connection to Cloudflare itself, so it has no open port.
flowchart LR
  A["<b>Owner Dashboard</b><br/>service token"] --> C{"<b>Cloudflare Access</b><br/>allowed?"}
  B["<b>Your browser</b><br/>your email sign-in"] --> C
  C -- no --> X["<b>Refused</b>"]
  C -- yes --> T["<b>Tunnel</b>"]
  T --> D["<b>Gem Life API</b><br/>127.0.0.1:8180"]:::key
  D --> E["<b>SQLite and files</b><br/>/var/lib/gemlife"]
  E --> F["<b>Nightly backup</b><br/>/var/backups/gemlife"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** the server opens the connection to Cloudflare itself, so it has no open port.

| On the server | What it holds |
|---|---|
| `/opt/gemlife/current` | The running release. `previous` is the one before it |
| `/etc/gemlife/gemlife.env` | Settings and secrets, readable by root only |
| `/etc/gemlife/host-env` | `fit` or `prod`, for the life of the server |
| `/var/lib/gemlife` | The database and uploaded files |
| `/var/backups/gemlife` | Database backups in `database/`, file archives in `files/` |

**Names in the examples:** `gemlife-prod` stands for the server's name in your `~/.ssh/config`. Addresses, tokens and passwords never go into this repository.

## Set up a server

Each step that creates something in an account, or copies real data, needs the owner's yes first.

1. **Create the VM** in the Oracle console: Ubuntu 24.04, shape `VM.Standard.A1.Flex` (arm64), your SSH key, and SSH allowed from your own address only. The scripts refuse another processor type or Ubuntu version.
2. **Prepare it.** This installs updates, the services and `cloudflared`.

   ```bash
   scp -r deploy/oci gemlife-prod:gemlife-setup && ssh -t gemlife-prod 'sudo ./gemlife-setup/bootstrap-host.sh prod'
   ```

3. **Fill in the settings** on the server. Use a new password, not the one on your Mac. The account ID must be the one that owns the data you will copy.

   ```bash
   ssh -t gemlife-prod 'sudo cp -n /etc/gemlife/gemlife.env.example /etc/gemlife/gemlife.env && sudo nano /etc/gemlife/gemlife.env'
   ```

4. **Protect the address before it exists.** In Cloudflare Zero Trust, create an Access application for the API hostname with two policies: *Service Auth* for the dashboard's service token, and *Allow* for your email. Create a second one for the SSH hostname with your email only.
5. **Connect the Tunnel.** Create a Tunnel, run its install command on the server, then add the two hostnames: the API to `http://127.0.0.1:8180` and SSH to `ssh://localhost:22`.
6. **Close SSH to the internet.** Once SSH works through the Tunnel, remove the SSH rule from the VM's security list.
7. **Deploy** (next section), then [bring the data over](#bring-the-data-over).
8. **Check it** with [the live checks](#live-checks).

## Release

```bash
deploy/oci/deploy.sh gemlife-prod --env prod
```

- **What it ships:** the bundle CI built for that commit in the **Server bundle** workflow. `prod` takes the newest commit on `master`, and `fit` the newest on `staging`. Add `--commit <sha>` for an older one on the same branch.
- **Before it switches:** the server checks its environment, the settings and the bundle's checksum, and makes a backup.
- **If the new release isn't healthy:** the server goes back to the one before, and the command ends with an error.
- **Migrations aren't run for you.** If the release has one, run it right after the deploy, with the owner's yes. Parts of the app that need it answer with errors until then.

  ```bash
  ssh -t gemlife-prod 'sudo gemlife-admin --allow-prod-migration bootstrap-legacy-database --confirm-database-filename GemLife_DB_prod.sqlite'
  ```

**Roll back:** this returns to the release before. It doesn't undo a migration; for that, restore the backup too.

```bash
deploy/oci/deploy.sh gemlife-prod --env prod --rollback
```

## Back up and restore

- **When:** every night around 08:00 UTC, and before each deploy. The newest 14 are kept.
- **What:** [the full backup](Live-Database-Backups.md) of the database, and an archive of the uploaded files.
- **If one fails:** the service shows as failed and earlier backups stay. Nothing sends an alert yet.
- **To do (owner, #581):** choose where a copy off the server goes. Until then, losing the server loses its backups.

| Task | Command on the server |
|---|---|
| Back up now | `sudo systemctl start gemlife-backup` |
| See the last result | `systemctl status gemlife-backup` |
| List backups | `sudo ls /var/backups/gemlife/database /var/backups/gemlife/files` |
| Test a backup, changing nothing | `sudo gemlife-restore --check <backup>` |
| Restore a backup | `sudo gemlife-restore <backup> --files <archive>` |
| Read the API's log | `sudo journalctl -u gemlife-api -n 100` |

**How a restore works:** it checks the checksum, SQLite's integrity check and every table's row count first. Then it stops the API, swaps the database and starts the API again. What it replaced moves to `/var/lib/gemlife/replaced-<time>`.

**Example:** `sudo gemlife-restore --check gemlife-backup-prod-20270105T080412Z-1a2b3c4d` answers `Checked: 47 tables and 1200 rows match the backup's list.`

## Bring the data over

**Before real data is copied:** the rollout checks in [Deployment-Security.md](Deployment-Security.md) must pass, including the review of who owns each row.

1. **Back up on the Mac:** quit Gem Life, then run `Scripts/gemlife backup --environment prod`.
2. **Archive the uploaded files** in your `ASSET_DIRECTORY` as `gemlife-files-<time>.tar.gz`, for example `gemlife-files-20270105T080000Z.tar.gz`.
3. **Copy both** into `/var/backups/gemlife/database/` and `/var/backups/gemlife/files/` on the server.
4. **Test, then restore** with the commands above. A server takes only backups from its own environment.

**To do (owner, #581):** decide which copy is the main one afterwards. Two copies that are both edited can't be merged. Recommended: the server, with the Mac copy refreshed from its backups.

## Live checks

- **Anonymous:** a request to the API hostname with no sign-in is refused by Access.
- **Ports:** a connection to the VM's public address times out on ports 22 and 8180.
- **Dashboard:** with the Mac off, it lists goals and saves one.
- **Restart:** after `sudo reboot`, the API and the Tunnel come back by themselves.
- **Backup:** `gemlife-restore --check` passes on a backup made on the server.

## What runs where

- **Rehearsed:** [`deploy/oci/rehearse.sh`](../deploy/oci/rehearse.sh) runs all of this in CI except Cloudflare, the SSH part of `deploy.sh`, and the VM itself.
- **Changing a script here:** `deploy.sh` and `host-release.sh` are used from your checkout. The installed services, and the `gemlife-` commands, change only when you run `bootstrap-host.sh` on the server again.
- **Merging doesn't deploy.** The server changes only when someone runs `deploy.sh`.
