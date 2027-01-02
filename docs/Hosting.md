# Host Gem Life on its server

**What this is:** how the Gem Life API runs on an always-on Oracle Cloud server, and how to set it up, release to it, back it up and restore it ([#581](https://github.com/GemsForge/GemsForgeAPI/issues/581), [#802](https://github.com/GemsForge/GemsForgeAPI/issues/802), [#826](https://github.com/GemsForge/GemsForgeAPI/issues/826), [#892](https://github.com/GemsForge/GemsForgeAPI/issues/892)).

**Status (2 Jan 2027):** the scripts are ready and rehearsed in CI on synthetic data. The server is chosen but still runs Aura's staging. No R2 bucket or key exists yet.

**Decided (owner, 2 Jan 2027, [project thread](https://claude.ai/code/project/chan_018MnEGNTHG9FR2ZxG9Eepgc?thread=cmsg_018MnEGNTHG9FR2ZxG9EepgcKuYF9tEHRMhmZyPvwY2B1Y)):**

- **Server:** Gem Life replaces Aura's staging on `aura-fit`, a free Oracle `VM.Standard.E2.1.Micro` (x86_64, 1 GB). This replaces the 27 Dec choice of an A1 (arm64), which Oracle had no free capacity for.

**Decided (owner, 27 Dec 2026, [#581](https://github.com/GemsForge/GemsForgeAPI/issues/581)):**

- **Main copy:** the server is the system of record. The Mac copy is refreshed from the server's backups and not edited.
- **Off-server copies:** a private Cloudflare R2 bucket. The server encrypts each copy before it is sent, and only the owner holds the key that opens it.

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
  E --> F["<b>Nightly backup</b><br/>/var/backups/gemlife"]
  F --> G["<b>Encrypted copy</b><br/>private R2 bucket"]:::done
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

## Take over `aura-fit`

**What this is:** the steps that turn Aura's staging server into Gem Life's. The server itself is kept, because Oracle may have no free one to give back.

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: From Aura's staging to Gem Life
%% caption: Aura can come back until its data is deleted, which is the last step.
flowchart TD
  A["<b>Look</b><br/>what runs there"] --> B["<b>Stop Aura</b><br/>deploys, then the app"]
  B --> C["<b>Final backup</b><br/>copied to your Mac"]
  C --> D{"<b>Copy opens</b><br/>and matches?"}
  D -- no --> U["<b>Start Aura again</b>"]
  D -- yes --> E["<b>Set up Gem Life</b><br/>close Aura's access"]:::key
  E --> F["<b>Delete Aura's data</b><br/>after its own yes"]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** Aura can come back until its data is deleted, which is the last step.

**Needs the owner's yes:** once before step 2, and again before step 7. Run the commands on your Mac.

1. **Look first.** This changes nothing. Stop if it shows an app other than Aura's, such as DevWiki.

   ```bash
   ssh aura-fit 'uname -m; free -m; df -h /; swapon --show; systemctl list-units --type=service --state=running --no-pager'
   ```

2. **Stop Aura's automatic deploys, then Aura.** Aura's staging site stops working here.

   ```bash
   gh workflow disable deploy-fit-api.yml --repo GemsForge/aura-logbook-api
   ```

   ```bash
   ssh aura-fit 'sudo systemctl disable --now aura-fit-backup.timer aura-api'
   ```

3. **Make the final backup and copy it to your Mac.** It holds Aura's database, photos and keys.

   ```bash
   ssh aura-fit 'sudo systemctl start aura-fit-backup'
   ```

   ```bash
   (umask 077; mkdir -p ~/aura-fit-final; ssh aura-fit 'sudo sh -c "cat \$(ls -1t /var/backups/aura-fit/aura-fit-*.tar.gz | head -1)"' > ~/aura-fit-final/aura-fit.tar.gz)
   ```

4. **Check the copy.** The first two commands must print the same checksum, and the last one `ok`.

   ```bash
   ssh aura-fit 'sudo sh -c "sha256sum \$(ls -1t /var/backups/aura-fit/aura-fit-*.tar.gz | head -1)"'
   ```

   ```bash
   shasum -a 256 ~/aura-fit-final/aura-fit.tar.gz
   ```

   ```bash
   tar -xzf ~/aura-fit-final/aura-fit.tar.gz -C ~/aura-fit-final && sqlite3 ~/aura-fit-final/aura-fit/auralogbook-fit.db 'PRAGMA integrity_check;'
   ```

5. **Close Aura's automatic access**, before any Gem Life data is there. The first command removes the key GitHub deploys with. The second must print `0`. In Cloudflare Zero Trust, also delete the service token `aura-fit-github-deploy` and its policy on **Aura SSH FIT**, so only your email is left.

   ```bash
   ssh aura-fit "sed -i '/aura-fit-github-deploy/d' ~/.ssh/authorized_keys"
   ```

   ```bash
   ssh aura-fit "grep -c aura-fit-github-deploy ~/.ssh/authorized_keys"
   ```

6. **Add the server's new name** on your Mac, then do [Set up a server](#set-up-a-server) from step 2. `aura-fit` keeps working as a second name until step 8.

   ```bash
   sed -i '' 's/^Host aura-fit$/Host aura-fit gemlife-prod/' ~/.ssh/config
   ```

7. **Delete Aura's data from the server**, once Gem Life passes [the live checks](#live-checks). This can't be undone; only the copy on your Mac is left. Aura's settings file isn't in that copy.

   ```bash
   ssh -t gemlife-prod 'sudo rm -rf /opt/aura-api /var/lib/aura-fit /var/backups/aura-fit /etc/aura-api /usr/local/sbin/aura-fit-backup /etc/systemd/system/aura-api.service /etc/systemd/system/aura-fit-backup.service /etc/systemd/system/aura-fit-backup.timer && sudo systemctl daemon-reload && sudo userdel aura'
   ```

8. **Rename the server everywhere**, so nothing still says Aura. It waits until here because Aura can't come back after step 7.

   | Where | Old name | New name |
   |---|---|---|
   | Oracle console, the instance's name | `aura-fit` | `gemlife-prod` |
   | The server's own name | what `hostname` prints | `gemlife-prod` |
   | Cloudflare Tunnel | `aura-api-fit` | `gemlife-prod` |
   | SSH address | `aura-ssh-fit.gemsforge.com` | `gemlife-ssh.gemsforge.com` |
   | Cloudflare Access application for SSH | **Aura SSH FIT** | **Gem Life SSH** |
   | Your Mac's SSH settings | `aura-fit`, `aura-fit-direct` | `gemlife-prod`, `gemlife-prod-direct` |

   - **Rename the server itself:**

     ```bash
     ssh -t gemlife-prod 'echo "127.0.1.1 gemlife-prod" | sudo tee -a /etc/hosts && sudo hostnamectl set-hostname gemlife-prod'
     ```

   - **Add the new SSH address beside the old one.** In Cloudflare, rename the Access application and add the new address to it first, so the address is never open without your sign-in. Then add it to the Tunnel, to `ssh://localhost:22`. Keep the old one for now.
   - **Switch your Mac to the new names.** This keeps the old settings in `~/.ssh/config.aura`.

     ```bash
     sed -i.aura -e 's/^Host aura-fit gemlife-prod$/Host gemlife-prod/' -e 's/^Host aura-fit-direct$/Host gemlife-prod-direct/' -e 's/aura-ssh-fit\.gemsforge\.com/gemlife-ssh.gemsforge.com/' ~/.ssh/config
     ```

   - **Test it.** This must print `gemlife-prod`. If it doesn't, run `cp ~/.ssh/config.aura ~/.ssh/config` and stop.

     ```bash
     ssh gemlife-prod hostname
     ```

   - **Only then remove the old address** from the Tunnel, the Access application and DNS. Rename the Tunnel and the Oracle instance in their consoles; neither restarts anything.

**Undo, before step 7:** start Aura, then turn its deploys on again. If step 5 is done, its deploys also need a new key and token.

```bash
ssh aura-fit 'sudo systemctl enable --now aura-api aura-fit-backup.timer'
```

```bash
gh workflow enable deploy-fit-api.yml --repo GemsForge/aura-logbook-api
```

## Set up a server

Each step that creates something in an account, or copies real data, needs the owner's yes first.

1. **Create the VM** in the Oracle console, unless you [took over `aura-fit`](#take-over-aura-fit): Ubuntu 24.04, shape `VM.Standard.E2.1.Micro` (x86_64), your SSH key, and SSH allowed from your own address only. The scripts refuse another processor type or Ubuntu version.
2. **Prepare it.** This installs updates, the services and `cloudflared`, and adds 2 GB of swap to a server with under 2 GB of memory and none.

   ```bash
   scp -r deploy/oci gemlife-prod:gemlife-setup && ssh -t gemlife-prod 'sudo ./gemlife-setup/bootstrap-host.sh prod'
   ```

3. **Make the backup key and the bucket**: follow [Set up the off-server copies](#set-up-the-off-server-copies). A deploy is refused while a setting still has its `<placeholder>`.
4. **Fill in the settings** on the server. Use a new password, not the one on your Mac. The account ID must be the one that owns the data you will copy.

   ```bash
   ssh -t gemlife-prod 'sudo cp -n /etc/gemlife/gemlife.env.example /etc/gemlife/gemlife.env && sudo nano /etc/gemlife/gemlife.env'
   ```

5. **Protect the address before it exists.** In Cloudflare Zero Trust, create an Access application for the API hostname with two policies: *Service Auth* for the dashboard's service token, and *Allow* for your email. Create a second one for the SSH hostname with your email only.
6. **Connect the Tunnel.** Create a Tunnel, run its install command on the server, then add the two hostnames: the API to `http://127.0.0.1:8180` and SSH to `ssh://localhost:22`. On `aura-fit` the Tunnel and its SSH hostname already work: add only the API hostname, and remove the one for Aura's API.
7. **Close SSH to the internet.** Once SSH works through the Tunnel, remove the SSH rule from the VM's security list.
8. **Deploy** ([Release](#release)), then [bring the data over](#bring-the-data-over).
9. **Check it** with [the live checks](#live-checks).

## Set up the off-server copies

Creating the bucket, the token and the key each needs the owner's yes. Install the two tools on your Mac first:

```bash
brew install age rclone
```

**1. Make the key pair, on your Mac only.** The command asks for a passphrase, saves the private key locked with it, and prints the public key (`age1...`).

```bash
(umask 077; age-keygen | age --encrypt --passphrase --armor > ~/gemlife-backup-key.age)
```

- **Private key:** keep `gemlife-backup-key.age` and its passphrase in your password manager, and a second copy outside it: the file on a USB stick, and the passphrase on paper kept apart from the stick. Never put it on the server, in this repository, in a chat or in R2.
- **Test it:** run this on the copy you stored. It must print the same `age1...` key.

  ```bash
  age --decrypt ~/gemlife-backup-key.age | age-keygen -y
  ```

- **If you lose it, every copy in R2 is unreadable, for good.** Nobody can reset it. Make a new pair, put the new public key on the server, and the copies from then on open with the new key.
- **If someone else gets it:** do the same, and treat the older copies as readable by them.

**2. Create the bucket** in the Cloudflare dashboard under **R2**, used for nothing else, for example `gemlife-backups`. Leave its public URL and custom domain off.

**3. Add its two rules** in the bucket's **Settings**:

| Rule | Prefix | Value | Why |
|---|---|---|---|
| [Bucket lock](https://developers.cloudflare.com/r2/buckets/bucket-locks/) | none, so all objects | 30 days | Nobody can delete or overwrite a newer copy, even with the server's token |
| [Object lifecycle](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) | none, so all objects | Delete after 90 days | Old personal data doesn't pile up. The server never deletes a copy |

- **What the lock covers:** if the server is broken into, you have 30 days to notice before the last good copies can be deleted.
- **Cost:** [R2 includes 10 GB a month](https://developers.cloudflare.com/r2/pricing/). 90 nights fit while one night's copy is under about 100 MB. For bigger copies, lower the 90 days or pay for the rest.

**4. Create two [R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)**, each applied to this one bucket only:

| Token | Permission | Where it lives |
|---|---|---|
| Server | Object Read & Write | `/etc/gemlife/gemlife.env` on the server, nowhere else |
| Mac | Object Read only | Your password manager |

Neither can change the bucket's rules; that takes an Admin token, which nothing here needs.

**5. Fill in the server's settings:** `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `BACKUP_PUBLIC_KEY`, in the same file as the others.

**6. Check it** once the server has a backup: run `sudo systemctl start gemlife-offsite`, then [bring one copy back](#restore-from-r2).

## Release

```bash
deploy/oci/deploy.sh gemlife-prod --env prod
```

- **What it ships:** the bundle CI built for that commit in the **Server bundle** workflow. `prod` takes the newest commit on `master`, and `fit` the newest on `staging`. Add `--commit <sha>` for an older one on the same branch. Bundles built before #892 are for arm64 and can't be deployed.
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

- **When:** every night around 08:00 UTC, and before each deploy. The newest 14 are kept on the server.
- **What:** [the full backup](Live-Database-Backups.md) of the database, and an archive of the uploaded files.
- **Off the server:** after each successful backup, `gemlife-offsite` encrypts the snapshot with its manifest, and the file archive, and sends them to R2. The CSVs stay on the server.
- **If a backup fails:** the service shows as failed and earlier backups stay. Nothing sends an alert yet.
- **If a copy to R2 fails, or R2 isn't set up:** `gemlife-offsite` shows as failed and the log says why. The local backups stay, and the next run sends every one the bucket misses. Deploys and rollbacks still work; the next deploy prints a warning.

| Task | Command on the server |
|---|---|
| Back up now | `sudo systemctl start gemlife-backup` |
| See the last result | `systemctl status gemlife-backup` |
| Send the copies to R2 now | `sudo systemctl start gemlife-offsite` |
| See the last copy's result | `systemctl status gemlife-offsite` |
| List backups | `sudo ls /var/backups/gemlife/database /var/backups/gemlife/files` |
| Test a backup, changing nothing | `sudo gemlife-restore --check <backup>` |
| Restore a backup | `sudo gemlife-restore <backup> --files <archive>` |
| Read the API's log | `sudo journalctl -u gemlife-api -n 100` |

**How a restore works:** it checks the checksum, SQLite's integrity check and every table's row count first. Then it stops the API, swaps the database and starts the API again. What it replaced moves to `/var/lib/gemlife/replaced-<time>`.

**Example:** `sudo gemlife-restore --check gemlife-backup-prod-20270105T080412Z-1a2b3c4d` answers `Checked: 47 tables and 1200 rows match the backup's list.`

## Restore from R2

Use this when the server or its backups are gone. The copy is opened on your Mac, because the private key never goes on the server.

1. **List the copies.** Each command asks for the bucket, its address (`https://<account ID>.r2.cloudflarestorage.com`) and the Mac's token.

   ```bash
   deploy/oci/fetch-offsite.sh list prod
   ```

2. **Fetch one backup and the file archive made just after it.** It asks for the key's passphrase, once for each, and checks the snapshot against its manifest.

   ```bash
   deploy/oci/fetch-offsite.sh get prod ~/gemlife-backup-key.age ~/gemlife-restore <backup> <archive>
   ```

3. **Send it to the server.** On a new server, [set it up](#set-up-a-server) and deploy first.

   ```bash
   scp -r ~/gemlife-restore gemlife-prod:gemlife-restore
   ```

   ```bash
   ssh -t gemlife-prod 'sudo cp -r gemlife-restore/database gemlife-restore/files /var/backups/gemlife/ && sudo chown -R gemlife:gemlife /var/backups/gemlife && rm -r gemlife-restore'
   ```

4. **Test, then restore** with `gemlife-restore`, as in the table above.
5. **Delete `~/gemlife-restore`** on your Mac. It holds your data unencrypted.

**Example:** `deploy/oci/fetch-offsite.sh get prod ~/gemlife-backup-key.age ~/gemlife-restore gemlife-backup-prod-20270105T080412Z-1a2b3c4d gemlife-files-20270105T080415Z.tar.gz` ends with `Opened and checked: …`.

**After a break-in:** pick a copy from before it. Encryption keeps others from reading a copy, but whoever controls the server can send bad ones under new names.

## Refresh the Mac copy

The Mac copy is for reading while you're offline. **Anything changed in it is lost at the next refresh**, and nothing goes from the Mac to the server.

1. **Update Gem Life on the Mac** to the release the server runs, so the app and the database match.
2. **Fetch the newest backup** as in steps 1 and 2 of [Restore from R2](#restore-from-r2).
3. **Quit Gem Life**, and wait until no backup is running.
4. **Move the old copy aside:** the file in `DATABASE_PATH_PROD`, and the ones beside it ending in `-wal`, `-shm` or `-journal` if they exist. Leaving those behind damages the new copy.
5. **Put the new one in its place:** copy the `.sqlite` file from `~/gemlife-restore/database/<backup>/` to the exact path in `DATABASE_PATH_PROD`.
6. **Files:** move the old `ASSET_DIRECTORY` folder aside, make an empty one with the same name, and unpack the archive into it with `tar -xzf <archive> -C <folder>`.
7. **Open Gem Life**, check it, then delete `~/gemlife-restore` and what you moved aside.

## Bring the data over

**Before real data is copied:** the rollout checks in [Deployment-Security.md](Deployment-Security.md) must pass, including the review of who owns each row.

1. **Back up on the Mac:** quit Gem Life, then run `Scripts/gemlife backup --environment prod`.
2. **Archive the uploaded files** in your `ASSET_DIRECTORY` as `gemlife-files-<time>.tar.gz`, for example `gemlife-files-20270105T080000Z.tar.gz`.
3. **Copy both** into `/var/backups/gemlife/database/` and `/var/backups/gemlife/files/` on the server, then run `sudo chown -R gemlife:gemlife /var/backups/gemlife` there.
4. **Test, then restore** with the commands above. A server takes only backups from its own environment.

**From then on, the server is the main copy** (owner, 27 Dec 2026, #581). Stop editing on the Mac: two copies that are both edited can't be merged. [Refresh the Mac copy](#refresh-the-mac-copy) from the server's backups instead.

## Live checks

- **Anonymous:** a request to the API hostname with no sign-in is refused by Access.
- **Ports:** a connection to the VM's public address times out on ports 22 and 8180.
- **Dashboard:** with the Mac off, it lists goals and saves one.
- **Restart:** after `sudo reboot`, the API and the Tunnel come back by themselves.
- **Backup:** `gemlife-restore --check` passes on a backup made on the server.
- **Copy in R2:** `gemlife-offsite` succeeds, a copy fetched with the Mac's token opens with your key and passes `gemlife-restore --check`, and deleting that copy in the dashboard is refused by the bucket lock.

## What runs where

- **Rehearsed:** [`deploy/oci/rehearse.sh`](../deploy/oci/rehearse.sh) runs all of this in CI except Cloudflare, the SSH part of `deploy.sh`, and the VM itself. For R2 it uses a local S3 server, so the real bucket, its token and its rules are proved by the live checks.
- **Changing a script here:** `deploy.sh` and `host-release.sh` are used from your checkout. The installed services, and the `gemlife-` commands, change only when you run `bootstrap-host.sh` on the server again.
- **Merging doesn't deploy.** The server changes only when someone runs `deploy.sh`.
