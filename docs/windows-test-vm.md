# Renting a Windows machine for Ditto Desktop

Research only. Nothing in this note was signed up for, provisioned, or billed.
Prices are public list rates in USD, captured 9 December 2026, before tax.
They move. Re-check the vendor page before spending.

Peyton wants a real Windows desktop he can open from his MacBook, and that a
coding agent can drive: installers, GUI automation, screenshots. New Ditto
infrastructure should stay on AWS. The use assumed below is about **4 hours a
day, 22 weekdays, 88 hours a month**. A machine left running all month is a
different bill and is called out where it matters.

## Recommendation

Use **Amazon EC2 in us-east-1, stopped when idle**. Two sizes, not two vendors:

| Job                                                   | Instance                                            | Windows on-demand |  88 hours | Left on all month |
| ----------------------------------------------------- | --------------------------------------------------- | ----------------- | --------: | ----------------: |
| Installer, Chrome profiles, connectors, notifications | `t3.xlarge` (4 vCPU, 16 GiB, no GPU)                | $0.24/hour        | about $21 |        about $175 |
| GPU or heavier UI                                     | `g4dn.xlarge` (4 vCPU, 16 GiB, one NVIDIA T4 16 GB) | $0.71/hour        | about $62 |        about $518 |

Add a gp3 volume (80–150 GB is about $6–12 a month even while the instance is
stopped) and, if a public address is kept while stopped, an idle public IPv4
(about $0.005/hour, roughly $3.60 a month). A careful stop-and-release of the
address keeps the 4-hour-a-day bill near **$30–40** for the CPU desktop and
**$75–90** for the T4. Forgetting to stop the T4 is a ~$500 month.

This is the AWS path that matches “new infra on AWS”, bills by the second
after a 60-second minimum, and gives an agent a real shell plus a desktop.
It is **Windows Server with the desktop experience** (license included), not
a Windows 11 Home/Pro laptop image. GitHub’s `windows-2025` runner is the
same class of OS. Use it for the installer, paths, Chrome, connectors, and
toasts. When a bug only shows up on a consumer Windows 11 PC (Microsoft
Store, a vendor GPU driver, a laptop lid), rent a Windows 11 client for that
session. Do not make the client desktop the always-on lab.

## What each option actually is

### AWS EC2 Windows

License-included AMIs are Windows Server 2022 or 2025. Stop the instance and
compute billing stops; the disk remains. RDP is the display. The Mac client
is Microsoft Remote Desktop, or the AWS console. Do not leave port 3389 open
on `0.0.0.0/0`. Reach it through SSM port forwarding.

Windows 11 client images on EC2 are a bring-your-own-license path and
usually want a dedicated host. That is the wrong default for an 88-hour
month.

Sources: [t3.xlarge Windows](https://instances.usage.ai/aws/ec2/t3.xlarge/windows),
[g4dn.xlarge Windows](https://instances.usage.ai/aws/ec2/g4dn.xlarge/windows)
(both read from the AWS price list on 5–8 December 2026).

### Amazon WorkSpaces

A managed desktop with a Mac client and an AutoStop mode that is closer to
“stop when idle” than a raw VM. In us-east-1, October 2026 list prices for
license-included Windows:

| Bundle                   | AlwaysOn |     AutoStop at 88 hours |
| ------------------------ | -------: | -----------------------: |
| Standard (2 vCPU, 4 GiB) |      $35 | $9.75 + 88 × $0.30 ≈ $36 |
| Power (4 vCPU, 16 GiB)   |      $78 |   $19 + 88 × $0.68 ≈ $79 |

Graphics bundles (G6f class, an NVIDIA L4) were quoted around $193 a month
and are not the cheap hourly option. WorkSpaces is a Windows Server desktop
experience unless you bring a Windows 11 license. AutoStop on recent
Windows 11 BYOL images may reboot instead of hibernate, which drops an
agent’s GUI session. Fine for Peyton. Awkward for an unattended agent.

Source: [WorkSpaces pricing notes, October 2026](https://www.logeshwaran.org/2026/10/what-is-amazon-workspaces-pricing.html).

### Google Cloud

A Windows Server VM plus an NVIDIA T4 is in the same band as EC2. One public
comparison on 29 October 2026 put `n1-standard-4` + T4 near $0.54/hour before
the Windows license, and Google’s own price sheet charges Windows Server at
$0.046 per visible vCPU-hour ($0.184/hour on 4 vCPUs) plus $0.35/hour for the
T4. Call it **about $0.70–0.90/hour** and **about $70–90 for 88 hours**, plus
a persistent disk. GCP also sells a virtual-workstation license on top for
some GPU images. There is no reason to open a second cloud account for this
while Ditto’s new infrastructure is on AWS.

Sources: [Compute Engine pricing](https://cloud.google.com/compute/all-pricing),
[GPU pricing](https://cloud.google.com/compute/gpus-pricing).

### Azure VM, Windows 365, Dev Box

`Standard_D4s_v5` Windows in East US was **$0.376/hour** on 8 December 2026
(about $33 for 88 hours, about $274 if left on). `NC4as_T4_v3` Windows was
about **$0.71/hour**, the same band as `g4dn.xlarge`. Azure Hybrid Benefit
does not help unless Ditto already owns Windows Server licenses with
Software Assurance.

Windows 365 is a fixed seat. A 4 vCPU / 16 GiB Enterprise Cloud PC is on the
order of $60–90 a month with **no GPU**, and the GPU Standard seat is
**$537 a month**. Idle hours are not free. Dev Box is the same shape: a
monthly developer seat, not an hourly lab. Neither is a good fit for
“stop it when the agent is done”, and neither keeps new Ditto infra on AWS.

Sources: [D4s v5 Windows](https://instances.usage.ai/azure/vm/Standard_D4s_v5/windows),
[Windows 365 Enterprise pricing](https://www.microsoft.com/en-us/windows-365/enterprise/all-pricing).

### Shadow, Paperspace, and other desktops

These are the closest thing to a Windows 11 gaming PC with a Mac app.

| Offer                      | What you get                                                   | About 88 hours                                        |
| -------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| Shadow Neo, $37.99/month   | Windows desktop, RTX-class GPU, 210 hours included, Mac client | The subscription covers it, with a session-length cap |
| Shadow Power, $54.99/month | Larger GPU and RAM, 210 hours                                  | Same                                                  |
| Paperspace A4000           | $0.76/hour while powered on; disk and IP keep billing          | about $67 plus disk                                   |
| Paperspace RTX4000         | $0.56/hour                                                     | about $49 plus disk                                   |

Shadow is a real Windows client and a pleasant Mac connection. It is a poor
agent host: no AWS SSM, no IAM, hour caps, and a consumer account Peyton
would have to own. Paperspace (DigitalOcean) bills compute only while the
machine is on, which matches the 4-hour day, but it is a second vendor and
the desktop image is not Ditto’s AWS account. Use either only when EC2
cannot reproduce a Windows 11 client bug.

Sources: [Shadow offers](https://shadow.tech/us/shadowpc/offers/),
[Paperspace pricing, verified 29 May 2026](https://docs.digitalocean.com/products/paperspace/pricing/).

## Licensing gotchas

- License-included EC2, WorkSpaces, Azure, and GCP Windows images are
  **Windows Server**. The desktop looks like Windows. It is not Windows 11
  Pro, and the Microsoft Store, some notification paths, and some OEM GPU
  drivers differ from a customer laptop.
- Windows 11 client on AWS or Azure is **bring your own license**. Microsoft
  license mobility and, on AWS, a dedicated host or the WorkSpaces BYOL
  program apply. Do not assume a public “Windows 11” AMI is free to run on
  shared hardware.
- Do not buy SQL Server images. The license jumps the hourly price several
  times over for no benefit here.
- Spot and preemptible GPUs are cheaper and will disappear mid-installer.
  Do not use them for a test Peyton is watching.
- A stopped EC2 instance still owns its disk. A destroyed instance does not.
  Snapshot the volume before an experiment that might corrupt Windows.

## How Peyton connects from a Mac

1. Install Microsoft Remote Desktop from the Mac App Store, or use the
   WorkSpaces client if that product is chosen later.
2. Prefer **SSM port forwarding** over a public RDP listener:

   ```bash
   aws ssm start-session \
     --target i-0123456789abcdef0 \
     --document-name AWS-StartPortForwardingSession \
     --parameters '{"portNumber":["3389"],"localPortNumber":["13389"]}'
   ```

3. In Microsoft Remote Desktop, add `localhost:13389` and the test user.
4. Stop the instance when the session is over. `t3` and `g4dn` both stop
   cleanly. The next start takes a minute or two, not a new install.

## How a coding agent drives it

An agent should not hold the Windows password, and it should not depend on
an interactive RDP window staying unlocked. GUI tools attached to an RDP
session die when the session locks.

1. Put the instance in a private subnet. Attach an instance role that allows
   SSM. No inbound security-group rule for RDP.
2. Shell, file copy, and installers go through SSM Run Command or
   `aws ssm start-session`. The agent runs `Ditto-*-win-x64.exe /S` and
   reads the exit code. That is the same silent install the GitHub smoke uses.
3. For clicks and screenshots, create a local test user with autologon on
   this VM only, then run the automation **in that console session**
   (Playwright against the installed app’s remote-debugging port, or
   PowerShell UIAutomation). Have the script write PNGs under a known folder
   and pull them back with SSM. Do not ask the agent to “look through” Peyton’s
   RDP window.
4. Keep the GitHub `Desktop Windows` workflow as the check that runs on every
   relevant PR. The rented PC is for bugs the runner cannot see: a real GPU,
   a real Chrome profile, a notification toast, a security key.

No account was created for this note. The next spend is a human decision:
start one stopped `t3.xlarge` in us-east-1, or skip the rental until a
Windows 11-only bug shows up.
