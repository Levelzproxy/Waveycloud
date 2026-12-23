# Self-hosted runner setup for Roblox (Actions-based)

This is the only Actions-based method that solves both problems:
- Residential IP (your home network, no FunCaptcha)
- Your own GPU (low lag, not software encoding on a weak cloud CPU)

It needs a one-time setup on your home PC. After that, you trigger the workflow and open one URL.

## What you need
- A Linux PC at home (Ubuntu recommended)
- Docker installed (https://docs.docker.com/get-docker/)
- Google Chrome installed
- A GitHub account (you have this)

## Step 1: Install the self-hosted runner

1. Go to your repo on GitHub: Settings → Actions → Runners → New self-hosted runner.
2. Pick Linux and your architecture (x64 or ARM64).
3. Run the commands GitHub shows you on your home PC.
4. Start the runner: `./run.sh`

The runner connects out to GitHub over HTTPS. No ports to open.

## Step 2: Trigger the workflow

1. Go to Actions → "Roblox via Selkies on self-hosted runner" → Run workflow.
2. Enter a password (min 6 chars) for the Selkies web UI.
3. Wait for the job to start (may take 2-5 minutes on first run).

## Step 3: Open the URL

1. Watch the job logs for a line like:
   `https://xxxx-xx-xx-xx-xx.trycloudflare.com`
2. Open that URL in any browser (Chrome, Firefox, Safari, Edge).
3. Enter the password you set.
4. You see your home PC desktop with Chrome.
5. Go to roblox.com, sign in, play any game.

## Notes
- The session lasts until you cancel the workflow run (or 5 days max).
- Your PC must stay on and connected to the internet.
- Lag depends on your PC's GPU and your internet upload speed.
- For best results, use a wired connection, not Wi-Fi.
- Cancel the run when done to free up your PC.

## Troubleshooting
- If Docker is not installed, install it first: https://docs.docker.com/get-docker/
- If the Selkies container fails to start, check the job logs.
- If the tunnel URL doesn't appear, wait 30 seconds and refresh the logs.
- If Chrome is not in the container, open a terminal in Selkies and install it.
- If you are on Windows or Mac, this workflow won't work (Linux only). Use a Linux VM or WSL2.

## Alternative: Chrome Remote Desktop (not Actions-based)
If you don't want to use Actions, Chrome Remote Desktop (remotedesktop.google.com) gives you browser-based access to your home PC. It's simpler to set up but not Actions-based.
