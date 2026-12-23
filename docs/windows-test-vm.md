# Cloud Windows 11 Test VM (MacBook + Agent Automation)

> **Status (2026-12-09)**: Decided on an **on-demand Azure VM** that is deallocated except while someone is testing.
> Scripts: [`scripts/azure-win-vm/winvm.sh`](../scripts/azure-win-vm/winvm.sh). Agent skill: `.claude/skills/azure-windows-vm`.
> Nothing is provisioned yet; Azure billing setup comes first. The original research follows the decision section.

## Decision: on-demand Azure VM, CPU only

**A CPU-only VM is still a full cloud desktop.** RDP gives Windows its own virtual display, so the Windows App on a Mac
shows a normal Windows 11 desktop with no GPU. Electron/Chromium falls back to software rendering (WARP/SwiftShader),
which is what most customer laptops without a discrete GPU exercise anyway. Switch to the GPU size
(`winvm.sh resize gpu`) only to chase a GPU-specific bug.

**Pay only while testing.** An Azure VM that is _deallocated_ bills nothing for compute. What keeps billing is the disk and
the public IP. `winvm.sh stop` deallocates. On top of that, the VM deallocates itself after 45 idle minutes, and a nightly
auto-shutdown at 08:00 UTC catches anything left on. A VM that was only _shut down from inside Windows_ shows as
"Stopped" and **still bills compute**, which is why the scripts always deallocate.

### Monthly cost (eastus, Azure retail list prices, pulled 2026-12-09)

| Item                                                                         | Rate             | 10 h/mo       | 40 h/mo  | 120 h/mo |
| ---------------------------------------------------------------------------- | ---------------- | ------------- | -------- | -------- |
| `Standard_D4s_v5` (4 vCPU, 16 GB) with Windows 11 license rights (base rate) | $0.192/h         | $1.92         | $7.68    | $23.04   |
| …or with Windows Server 2025 license included (`WINVM_OS=server`)            | $0.376/h         | $3.76         | $15.04   | $45.12   |
| 128 GiB Standard SSD (E10), always billed                                    | $9.60/mo         | $9.60         | $9.60    | $9.60    |
| Standard static public IP, always billed                                     | $0.005/h         | $3.65         | $3.65    | $3.65    |
| **Total, Windows 11**                                                        |                  | **~$15**      | **~$21** | **~$36** |
| **Total, Windows Server**                                                    |                  | **~$17**      | **~$28** | **~$58** |
| GPU `Standard_NV6ads_A10_v5`, if resized (Win 11 base / Server)              | $0.454 / $0.73/h | +$2.6 / +$3.7 |          |          |

At ~10 hours a month the VM costs **about $15–17/month**, nearly all of it disk and IP. Ways to go lower:
a 64 GiB disk (`E6`, ~$4.80) and dropping the public IP for Tailscale would bring it to ~$7 plus usage.

### Licensing: pick one before `create`

- **Windows 11 (`WINVM_OS=win11`, default)**: real Windows 11 at the cheapest compute rate, but Microsoft requires
  _multitenant hosting rights_: a per-user Windows 11 Enterprise E3/E5 or VDA license, Microsoft 365 E3/E5 (or another plan
  that includes Windows Enterprise), **or** a Visual Studio subscription used for dev/test. `create` passes
  `--license-type Windows_Client`, which is Ditto attesting to one of these. If Ditto has none, a Windows 11 Enterprise
  E3 seat is roughly $7–10/user/month, so check what the Microsoft tenant already has.
- **Windows Server 2025 Desktop Experience (`WINVM_OS=server`)**: no extra license, it is in the hourly rate. Same Win32,
  Electron, NSIS, DPAPI, Chrome and toast behavior; differences are the Microsoft Store and some consumer shell defaults.
  Use this if the Windows 11 license question is not settled yet.

### Using it

```bash
az login                                    # once
scripts/azure-win-vm/winvm.sh create        # once, after billing exists; asks before creating anything
scripts/azure-win-vm/winvm.sh start         # ~1-2 min
scripts/azure-win-vm/winvm.sh rdp           # opens Windows App, password on the clipboard
scripts/azure-win-vm/winvm.sh stop          # deallocate: compute billing stops
```

Agents use `start`, `install <exe>`, `ssh`, `gui`, `screenshot`, `pull` and `stop`; see the skill for the loop.
`create` sets up OpenSSH (key-only), the idle watcher, a GUI runner task for the interactive desktop, a SYSTEM task
for `console` handoff, and a signature-checked Chrome install. RDP and SSH are open only to the caller's current IP.
The admin password is generated locally, kept in the macOS Keychain, and handed to Keychain, `az` and the VM through
stdin or a private temp file, never a command line. `winvm.sh autologon` also stores it on the VM as an LSA secret.
The VM's managed identity gets a custom role that can only read and deallocate that one VM. If `create` fails
partway, it deallocates the VM so nothing is left running without its safety nets.

---

# Original research

## Goal & Requirements

Rent a real Windows PC instead of buying a Windows laptop, for both interactive QA from a MacBook and automated agent testing of Ditto Desktop on Windows:

1. **Real Windows 11 desktop** with a display accessible from macOS (RDP / Amazon DCV / Parsec).
2. **Fully controllable by agents**: GUI automation (clicks, typing, window inspection), running NSIS installers, taking screenshots, and inspecting local Chrome/DPAPI/Toast notifications.
3. **Ideally GPU-capable**, and **billed hourly or stoppable when idle** (~4 hours/day, ~120 hours/month).
4. **Org preference**: Ditto prefers new infrastructure on **AWS** where practical.

---

## Executive Recommendation

There is one major licensing constraint that shapes this decision: **Microsoft's cloud licensing rules (SPLA / Multitenant Hosting Rights) forbid running Windows 11 on shared-tenancy VMs in AWS EC2 and Google Cloud.** Only **Azure** allows on-demand shared-tenancy Windows 11 VMs without a Dedicated Host; on **AWS**, real Windows 11 requires either **AWS WorkSpaces Personal (BYOL)** or an **EC2 Dedicated Host** (~$1,100+/mo minimum, which is a non-starter for 4h/day testing).

Because of that constraint, there are **two strong options** depending on how strictly you weigh "AWS-only" vs "exact consumer Windows 11 OS parity":

| Choice                                                                                                                                                    | Best If…                                                                                                                                                                                      | Estimated Monthly Cost (4h/day = 120h/mo)                                                                | Real Win 11?                                                                          | GPU?                                                 | Agent Automation Fit                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Option A (Recommended overall): Azure VM `Standard_NV6ads_A10_v5` (GPU) or `Standard_D4s_v5` (CPU) with Windows 11 Pro/Enterprise**                     | You want **real Windows 11** (SmartScreen, Win11 Toast notifications, Chrome App-Bound `v20` / DPAPI, MS Store apps) with zero Dedicated Host overhead and full hourly stop/deallocate.       | **~$35–$45/mo (CPU)** or **~$80–$105/mo (A10 GPU)** + SSD (~$10–$20/mo)                                  | **Yes (native)**                                                                      | Optional (NVIDIA A10 fractional GPU)                 | **Excellent** (OpenSSH + Tailscale + AutoLogon + Playwright/pywinauto)                                           |
| **Option B (Recommended AWS-native): AWS EC2 `g4dn.xlarge` (T4 GPU) or `c7i.xlarge` (CPU) with Windows Server 2022/2025 Desktop Experience + Amazon DCV** | Staying **100% inside Ditto's AWS account** matters more than exact Windows 11 consumer shell parity (covers 95% of Electron, NSIS, DPAPI, Chrome, Go sidecar, and GPU WebGL/WebGPU testing). | **~$45–$55/mo (CPU)** or **~$95–$115/mo (T4 GPU)** incl. 100 GB gp3 EBS (~$8/mo)                         | **No** (Windows Server Desktop Experience; real Win 11 on EC2 needs a Dedicated Host) | **Yes** (NVIDIA T4, 16 GB VRAM)                      | **Excellent** (AWS SSM + OpenSSH + Tailscale + EC2 Start/Stop API)                                               |
| **Option C (AWS-native + real Windows 11): AWS WorkSpaces Personal AutoStop (PowerPro or Graphics.g4dn) with Windows 11 BYOL**                            | You want **both AWS-native AND real Windows 11**, and Ditto already has eligible Microsoft 365 E3/E5 or Windows VDA E3 licenses.                                                              | **~$70–$105/mo (PowerPro CPU)** or **~$240–$260/mo (Graphics.g4dn GPU)** + M365/VDA license (~$8–$10/mo) | **Yes (BYOL)**                                                                        | Optional (`Graphics.g4dn` has high monthly base fee) | **Good**, but WorkSpaces adds AD/Directory Service overhead (~$36+/mo for Simple AD) and BYOL image import setup |

### Bottom-Line Pick

- **If you want the cleanest, cheapest real Windows 11 GPU box for both Peyton (from MacBook) and agents:** pick **Azure `Standard_NV6ads_A10_v5` (Windows 11 Pro/Enterprise)** (~$90–$115/mo total at 4h/day, or ~$45/mo on `Standard_D4s_v5` if GPU is only needed occasionally — you can resize the same OS disk between CPU and GPU SKUs in 2 minutes).
- **If you want zero new cloud accounts and 100% AWS-native IAM/billing/Terraform:** start with **AWS EC2 `g4dn.xlarge` (Windows Server 2022/2025 Desktop Experience + Amazon DCV)** (~$105/mo at 4h/day) for automated CI/agent testing, and only move to Azure Win 11 or WorkSpaces BYOL if a customer bug turns out to be Windows 11-shell-specific (e.g., Windows 11 Action Center / MS Store packaging).

---

## Detailed Provider Comparison

All monthly estimates assume **4 hours/day × 30 days = 120 active hours/month**, stopped/deallocated the remaining 600 hours/month, in US East (`us-east-1` / `eastus` / `us-east4`), with ~100–128 GB SSD storage. Prices are approximate on-demand list prices and should be confirmed in the cloud calculator before provisioning.

### 1. AWS EC2 Windows (Shared Tenancy vs Dedicated Host)

- **Specs & GPU**:
  - `g4dn.xlarge`: 4 vCPU, 16 GB RAM, 1× NVIDIA T4 (16 GB VRAM).
  - `c7i.xlarge` (CPU-only): 4 vCPU, 8 GB RAM (or `c7i.2xlarge`: 8 vCPU, 16 GB RAM).
- **Display from Mac**: **Amazon DCV** (free license included on EC2!) gives smooth 60 FPS GPU-accelerated streaming on macOS, plus standard **Microsoft Windows App (RDP)** over Tailscale.
- **Estimated Monthly Cost (120h/mo)**:
  - `g4dn.xlarge` (Windows Server AMI): ~$0.71/hr compute+license × 120h = ~$85 + 100 GB gp3 EBS (~$8) + optional Elastic IP when stopped (~$3.60) = **~$97–$105/mo**.
  - `c7i.xlarge` (Windows Server AMI): ~$0.36/hr × 120h = ~$43 + 100 GB gp3 (~$8) = **~$51–$55/mo**.
  - Real Windows 11 on EC2 Dedicated Host (`g4dn.metal` / `c6i` host): **~$1,100–$3,000+/mo** because Dedicated Hosts bill 24/7 even if the VM inside is stopped.
- **Pros**: Lives in Ditto's existing AWS account, trivial start/stop via AWS CLI/Lambda/EventBridge idle shutdown, AWS SSM Session Manager + Tailscale, free Amazon DCV.
- **Cons**: Shared tenancy only offers **Windows Server 2022/2025**, not Windows 11 (minor differences in default Defender/SmartScreen UI, Microsoft Store absence, Action Center toast behavior, and default browser/Edge settings).

### 2. AWS WorkSpaces Personal (AutoStop)

- **Specs & GPU**:
  - **PowerPro** (CPU): 8 vCPU, 32 GB RAM (~$14/mo base + ~$0.78/hr).
  - **Graphics.g4dn** (GPU): 4 vCPU, 16 GB RAM, 1× NVIDIA T4 (~$104/mo base + ~$1.00/hr).
- **Display from Mac**: Native AWS WorkSpaces client for macOS (DCV/PCoIP) + RDP over VPN/Tailscale.
- **Estimated Monthly Cost (120h/mo)**:
  - PowerPro AutoStop: ~$14 base + ~$94 compute + ~$36 Simple AD directory = **~$144/mo** (+ Win 11 BYOL license).
  - Graphics.g4dn AutoStop: ~$104 base + ~$120 compute + ~$36 Simple AD = **~$260/mo** (+ Win 11 BYOL license).
- **Pros**: Real Windows 11 supported on AWS (via BYOL), automatic AutoStop after configurable idle timeout (1h), AWS-native.
- **Cons**: Requires AWS Directory Service (adds ~$36/mo minimum), high fixed monthly base fee on `Graphics.g4dn`, and Windows 11 BYOL requires bringing eligible Microsoft licenses plus importing/validating a custom image (note: AWS relaxed old 100-seat minimums for WorkSpaces BYOL on dedicated/shared setups depending on license type, but Microsoft 365 E3/E5 or Windows Enterprise E3 VDA is still required and AWS WorkSpaces BYOL onboarding is heavier than clicking "Launch VM").

### 3. Microsoft Azure VM (Windows 11 Pro / Enterprise)

- **Specs & GPU**:
  - `Standard_D4s_v5` (CPU): 4 vCPU, 16 GB RAM (~$0.192/hr base Linux/AHB rate; ~$0.376/hr with pay-as-you-go Windows license).
  - `Standard_NV6ads_A10_v5` (GPU): 6 vCPU, 55 GB RAM, 1/6 NVIDIA A10 (4 GB VRAM, GRID drivers included) (~$0.45–$0.68/hr depending on license mode).
  - `Standard_NV12ads_A10_v5` (larger GPU): 12 vCPU, 110 GB RAM, 1/3 NVIDIA A10 (8 GB VRAM).
- **Display from Mac**: Native **Windows App** (Microsoft Remote Desktop) for macOS over Tailscale, or Parsec for 60 FPS GPU desktop.
- **Estimated Monthly Cost (120h/mo)**:
  - `Standard_D4s_v5` (Windows 11): ~$23–$45 compute + 128 GB Premium SSD (~$19/mo) or Standard SSD (~$10/mo) = **~$35–$65/mo**.
  - `Standard_NV6ads_A10_v5` (Windows 11 + A10 GPU): ~$55–$82 compute + 128 GB SSD (~$10–$19/mo) = **~$65–$105/mo**.
- **Pros**: **Only major cloud that legally runs real Windows 11 on shared-tenancy, stoppable hourly VMs** (zero Dedicated Host cost!). Supports native auto-shutdown schedules, `az vm deallocate` / `az vm start` via CLI, instant VM size switching (CPU ↔ GPU on the same disk), and standard Windows 11 Pro/Enterprise gallery images.
- **Cons**: Separate cloud account/billing from AWS (requires an Azure subscription + Microsoft 365 / Visual Studio / Windows 11 Enterprise E3 license for Azure Hybrid Benefit, or pay-as-you-go Windows Client pricing where offered).

### 4. Windows 365 Cloud PC & Microsoft Dev Box

- **Windows 365**:
  - Flat monthly pricing (always-on, NOT hourly). 4 vCPU / 16 GB = ~$41/mo (Enterprise); 8 vCPU / 32 GB = ~$66/mo; GPU tiers (`Windows 365 GPU`) start around **~$150–$250+/mo**.
  - Requires Microsoft Entra ID + Intune licensing. Good for a human's daily driver, poor for pay-per-hour GPU testing.
- **Microsoft Dev Box**:
  - Billed hourly with auto-hibernate (~$0.50/hr for 8 vCPU / 32 GB, capped at monthly max ~$66/mo; 120h/mo ≈ **~$60/mo** + storage).
  - Real Windows 11 Enterprise + Intune/Entra ID required. **No GPU SKUs** currently available for Dev Box.

### 5. Google Cloud Compute Engine

- **Specs & GPU**: `g2-standard-4` (4 vCPU, 16 GB RAM, NVIDIA L4 GPU) ≈ ~$0.71/hr compute + ~$0.18/hr Windows Server license = ~$0.89/hr (~$107/mo + ~$10 disk = **~$117/mo** at 120h/mo).
- **Licensing Gotcha**: Same Microsoft restriction as AWS EC2 — **shared tenancy only supports Windows Server**, while real Windows 11 requires **Sole-Tenant Nodes** (~$1,000+/mo minimum).
- **Verdict**: Worse fit than AWS EC2 (same Windows Server limitation, outside Ditto's AWS preference) and worse than Azure VM (no shared-tenancy Windows 11).

### 6. Dedicated Cloud PCs: Shadow PC & Paperspace (DigitalOcean)

- **Shadow PC (Shadow PC Pro / Power)**:
  - Real Windows 11 + dedicated NVIDIA RTX-class GPU for **~$33–$55/mo flat** (consumer Boost/Power ~$33–$50/mo; Shadow Pro ~$55+/mo).
  - **Dealbreakers for agent testing**:
    1. **Aggressive idle timeout (~30–60 minutes)**: Shadow automatically shuts down the VM if no human mouse/keyboard input comes through the Shadow streaming client (bypassing this violates Shadow's Terms of Service).
    2. **No cloud start/stop API** for agents to wake the VM on demand, and consumer plans restrict headless/unattended bot usage.
    3. Great for a human testing manually, **bad for autonomous agent testing**.
- **Paperspace (now DigitalOcean)**:
  - Legacy **Paperspace Core** offered hourly Windows VMs (`P4000` / `RTX4000` / `A4000`, ~$0.51–$0.76/hr + ~$7–$10/mo storage = **~$70–$105/mo** at 120h/mo) with Parsec/RDP and API start/stop.
  - **Major caveat**: DigitalOcean acquired Paperspace and has been deprecating/sunset-migrating legacy Paperspace Core Windows offerings in favor of Linux GPU Droplets. Windows 11 also requires BYOL (default templates are Windows Server 2019/2022 with Desktop Experience). Do not build new team tooling on legacy Paperspace Core.

---

## Microsoft Windows 11 Cloud Licensing Gotchas

1. **No SPLA for Windows 11 on AWS/GCP shared VMs**: Microsoft does not license Windows 10/11 desktop OS under SPLA for third-party clouds (AWS, GCP). Running a retail Windows 11 ISO on a shared EC2 instance violates Microsoft's license terms and is technically blocked or unsupported without a Dedicated Host.
2. **AWS Dedicated Host trap**: On AWS EC2, Windows 11 BYOL requires an **EC2 Dedicated Host**, which bills for the entire physical server 24/7 (~$1,100–$3,000/mo) regardless of how many hours the VM runs.
3. **Azure's unique exception**: Microsoft grants **Multitenant Hosting Rights** for Windows 11 on Azure shared VMs when licensed via:
   - **Windows 11 Enterprise E3/E5** (included in Microsoft 365 E3/E5, or standalone Windows 11 Enterprise E3 ~$7–$10/user/mo), OR
   - **Visual Studio Subscription** (Dev/Test subscription — explicitly covers QA/test VMs!).
     Check the "I confirm I have an eligible Windows 10/11 license with multitenant hosting rights" box when creating the Azure VM.
4. **Windows Server vs Windows 11 behavioral differences** (if choosing AWS EC2):
   - Windows Server lacks the Microsoft Store by default (matters for testing Store-installed Slack or MSIX).
   - SmartScreen and Windows Security defaults differ slightly from consumer Windows 11 Home/Pro.
   - Electron, NSIS installers, Win32 APIs, Chrome/DPAPI, Go sidecars, and Toast notifications (with `AppUserModelID`) work identically on both — **except** Chrome's newer `v20` App-Bound Encryption elevator service behavior should be verified on real Windows 11.

---

## Setup Steps (Recommended Paths)

### Path A: Azure Windows 11 VM (`Standard_NV6ads_A10_v5` or `Standard_D4s_v5`)

1. **Create VM** in Azure Portal / `az cli`:
   - Image: `MicrosoftWindowsDesktop:windows-11:win11-24h2-pro:latest` (or `win11-24h2-ent`).
   - Size: `Standard_D4s_v5` (CPU) or `Standard_NV6ads_A10_v5` (NVIDIA A10 GPU; install the Azure **NVIDIA GPU Driver Extension** so Direct3D/WebGL works smoothly).
   - Disk: 128 GB Standard SSD (E10, ~$10/mo when stopped) or Premium SSD.
   - Networking: **Do NOT expose RDP port 3389 to `0.0.0.0/0`.** Either use Tailscale only (zero public inbound ports) or restrict NSG to Peyton's IP.
2. **Enable Auto-Shutdown**:
   - In Azure VM → **Auto-shutdown**, set a daily safety cutoff (e.g., 10:00 PM local) plus an idle watcher script that runs `shutdown /s /t 60` + deallocates via Azure Automation/CLI if idle > 60 minutes (note: inside Azure, OS shutdown alone still bills compute unless the VM is **Deallocated** via `az vm deallocate`!).
3. **Install Tailscale & OpenSSH Server** on Windows:
   ```powershell
   winget install Tailscale.Tailscale
   Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
   Start-Service sshd
   Set-Service -Name sshd -StartupType Automatic
   ```
4. **Connect from MacBook**:
   - Install **Windows App** (formerly Microsoft Remote Desktop) from the Mac App Store.
   - Connect to `<tailscale-hostname>` on port `3389` (or install **Parsec** if GPU 60 FPS video/animation testing is needed).
5. **Install dev/test prerequisites**:
   - Google Chrome, Node 22, Bun, Git, Python 3.12 (`pywinauto`, `pyautogui`, `mss`, `pillow`).

### Path B: AWS EC2 (`g4dn.xlarge` Windows Server 2022/2025 + Amazon DCV)

1. **Launch EC2 instance** in Ditto's AWS account (Terraform or AWS Console):
   - AMI: Latest AWS Windows Server 2022/2025 Base (or AWS Marketplace **NICE DCV for Windows** AMI, which pre-installs NVIDIA GRID drivers + DCV server).
   - Instance type: `g4dn.xlarge` (T4 GPU) or `c7i.xlarge` (CPU).
   - Storage: 100 GB `gp3` EBS.
   - Security Group: **No public inbound RDP.** Connect via **Tailscale** or **AWS SSM Session Manager port forwarding** (`aws ssm start-session --target <id> --document-name AWS-StartPortForwardingSession --parameters portNumber=3389,localPortNumber=13389`).
2. **Auto-stop on idle**:
   - CloudWatch alarm on `CPUUtilization < 5%` for 60 minutes (or a lightweight Scheduled Task / EventBridge rule) triggers `EC2 Stop` action — stopped EC2 instances bill **$0 for compute/Windows license** (only ~$8/mo for the 100 GB gp3 EBS volume).
3. **Connect from MacBook**:
   - Use **Amazon DCV Viewer for macOS** (port 8443 over Tailscale/SSM) for hardware-accelerated 60 FPS desktop, or **Windows App** over RDP (port 3389).

---

## How an Agent Connects to and Drives the Windows VM

### 1. Wake / Sleep Lifecycle (Zero Wasted Spend)

- **AWS**: Agent runs `aws ec2 start-instances --instance-ids <id>` and waits for Tailscale SSH reachability (~45–60s), runs tests, then calls `aws ec2 stop-instances`.
- **Azure**: Agent runs `az vm start -g <rg> -n <vm>`, runs tests, then calls `az vm deallocate -g <rg> -n <vm>` (must be `deallocate`, not just `stop`, to stop compute billing).

### 2. Command Channel (OpenSSH over Tailscale)

- Configure Windows **OpenSSH Server** with SSH key auth (PowerShell as default shell: `New-ItemProperty -Path "HKLM:\SOFTWARE\OpenSSH" -Name DefaultShell -Value "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -PropertyType String -Force`).
- Agents copy built NSIS installers (`scp Ditto-x.y.z-win-x64.exe win-test:C:\Temp\`) and run commands non-interactively over SSH, or bind a T3 Code linked environment on the Windows VM.

### 3. Solving the Classic Windows GUI Testing Pitfall (Headless / Disconnected RDP Black Screen)

When a human disconnects from RDP, Windows locks the desktop and detaches the virtual display — **screenshots turn black and GUI clicks fail**. To make agent GUI automation rock-solid:

1. **Configure Windows AutoLogon** (Sysinternals `Autologon.exe`) for a dedicated `qa` local user so the interactive console session (`Session 1`) starts automatically on boot with an active desktop and GPU display.
2. **Attach a virtual display** (on GPU VMs, NVIDIA GRID / Virtual Display Driver or `IddSampleDriver` keeps a 1920×1080 display active even with zero RDP clients connected).
3. **Safe RDP handoff (`tscon`)**: When Peyton disconnects RDP, use a desktop shortcut running:
   ```cmd
   for /f "skip=1 tokens=3" %%s in ('query user %USERNAME%') do (
     %windir%\System32\tscon.exe %%s /dest:console
   )
   ```
   This hands the live GUI session back to the console display **without locking the screen**, so agents can immediately continue taking screenshots and driving windows.
4. **Launch GUI tasks in the interactive session**: SSH sessions run in non-interactive Session 0 (which cannot draw or click GUI windows). Run a lightweight agent daemon inside the logged-in user's Startup folder (Session 1) — or trigger GUI runners via `schtasks /run /tn "RunGuiAgent"` / `PsExec -i 1` — so Electron windows, Chrome, and screenshot tools run in the real interactive desktop session.

### 4. Agent Automation Stack on the VM

- **Installer & CLI testing**: Silent NSIS install (`Ditto-x.y.z-win-x64.exe /S /D=C:\Users\qa\DittoTest`), check shortcuts/registry (`HKCU\Software\Classes\ditto`), run `bun run test:desktop-windows-smoke` and `bun run test:desktop-install-smoke`.
- **Electron UI & Chrome CDP automation**: Launch `Ditto.exe --remote-debugging-port=9222` and drive it with **Playwright (`chromium.connectOverCDP`)** — deterministic DOM locators, zero flaky coordinates.
- **Native Windows OS UI & Screenshots** (UAC/SmartScreen/Toast notifications/tray icons/NSIS wizard UI):
  - **Windows UI Automation (UIA)** via `pywinauto` (Python) or FlaUI (.NET) to inspect native Win32/UWP accessibility trees and click buttons by name/AutomationId.
  - **Screenshots** via Python `mss` or PowerShell `System.Drawing.Graphics.CopyFromScreen`, copied back over SSH (`scp`) for agent visual inspection.
  - **Screen recordings** via `ffmpeg -f gdigrab -framerate 30 -i desktop out.mp4` for bug repros and demo captures.

---

## Decision Needed from Peyton Before Provisioning

1. **Preferred provider**:
   - **Azure Windows 11 VM** (`Standard_NV6ads_A10_v5` GPU ~$90/mo or `Standard_D4s_v5` CPU ~$45/mo at 4h/day) for **real Windows 11** without Dedicated Host cost, **OR**
   - **AWS EC2 `g4dn.xlarge`** (~$105/mo at 4h/day) to stay **100% in Ditto's AWS account** using Windows Server 2022/2025 Desktop Experience + Amazon DCV?
2. **GPU priority**: Start with a GPU instance right away (`A10` / `T4`), or start on a ~$45/mo CPU instance and scale up to GPU only when needed?
3. **Licensing**: Confirm whether Ditto already has a Visual Studio / Microsoft 365 E3+ / Windows 11 Enterprise E3 seat to attach if choosing Azure Win 11 or AWS WorkSpaces BYOL.
