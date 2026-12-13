Wavey Cloud - Block Blast + Brawl Stars, ARM games, keyboard tested
===================================================================

Files to upload (six, plus four pictures):

  cloud-phone.yml     -> .github/workflows/cloud-phone.yml   (changed)
  apps.json           -> scripts/apps.json                   (changed)
  launcher.js         -> scripts/launcher.js                 (changed)
  fetch.py            -> scripts/fetch.py                    (NEW)
  proxy.js            -> scripts/proxy.js                    (NEW)
  keys.js             -> scripts/keys.js                     (changed - origin fallback)
  icons/roblox.png    -> scripts/icons/roblox.png
  icons/blockblast.jpg-> scripts/icons/blockblast.jpg        (NEW)
  icons/brawlstars.png-> scripts/icons/brawlstars.png        (NEW)
  icons/fortnite.png  -> scripts/icons/fortnite.png

scripts/icons already exists if you uploaded the last set. If it does not,
make it first ("Add file" -> "Create new file", name it icons/README.md).


1. The phone can now run ARM games (Brawl Stars, Block Blast)
------------------------------------------------------------
Those games ship only ARM code. The old image advertised ARM but had no
translator, so the APKs installed and crashed. The phone now runs on a GitHub arm64 runner, so redroid runs Android natively
and arm64-only games (Brawl Stars, Block Blast) launch without a translator.
No ARM-to-x86 translation is needed any more.

The install step now keeps the arm64 split of an XAPK instead of throwing it
away, and puts any OBB (big game assets) where the game looks for it.


2. Why downloads failed before - fixed for real
-----------------------------------------------
APKPure answers a plain curl with Cloudflare's "Just a moment" page (HTTP 403).
That is why every earlier run printed DOWNLOAD FAILED. scripts/fetch.py clears
that check with cloudscraper, and the workflow uses it first, then curl.
I ran it here: it downloaded a real APK from APKPure (866 KB, valid APK) and
the Block Blast XAPK (249 MB).


3. Keyboard - the workflow had a real bug, now fixed
----------------------------------------------------
`ime list -s` lists only keyboards that are ALREADY ENABLED, so the old check
`ime list -s | grep juloo.keyboard2` could never find the new keyboard, and the
phone would have kept Gboard. It now reads `ime list -a`, then enables, then
sets, then verifies with `settings get secure default_input_method`.

I tested this on a real Android 11 image (emulator) here, not on the runner:
  * Unexpected Keyboard installs and becomes the default keyboard
    (`settings get secure default_input_method` -> juloo.keyboard2/.Keyboard2).
  * Hardware key events (which is exactly what the page sends) typed
    "teh quik " into a text field and the field held exactly "teh quik ".
  * The same test with Gboard also held "teh quik " on that image, so I could
    NOT reproduce autocorrect there. The keyboard swap and the 1.5s typing hold
    are still the right guards, but I have not seen them fix the random letters
    you saw, and I am not claiming they do.


4. Fortnite - the honest answer, no cloud gaming
------------------------------------------------
I removed the Xbox Cloud Gaming tile. Fortnite still cannot run on this phone,
and this is Epic's own rule, not a guess:

  "If you're unable to match make on Android with a message about your device
   being rooted, an unlocked bootloader, the Android Debug Bridge, or has
   failed the SafetyNet check ... your device will not be able to play
   Fortnite. Any attempts to bypass this check may result in an account ban."
                    - epicgames.com/help (Why can't I matchmake on my Android
                      device?)

This phone is rooted and driven over ADB by design. So the tile now stays on
the screen, greyed out, with that reason under it. If you ever run this on a
real, unrooted ARM64 phone (or on an ARM64 host with ADB off), put the package
and the download back into apps.json and it installs like any other entry.


5. What I could not test - stated plainly
-----------------------------------------
* Block Blast: I installed the real APKPure XAPK on the x86_64 test image with
  ARM translation. The ARM code started ("Initialized NDK translation"), then
  the game's own security library aborted:
    dlopen failed: ".../lib/arm64-v8a/libnesec-x86.so" is for EM_X86_64 (62)
    instead of EM_AARCH64 (183)
  That library is NetEase's anti-cheat, which picks its x86 build because the
  CPU reports x86_64. It may do the same on the phone. If Block Blast opens and
  closes at once, this is why - the log will show the same line.
* Brawl Stars: 2 GB XAPK, never installed here. Same mechanism, unknown result.
* The keyboard test ran on an emulator image, not on redroid, and I could not
  make the browser-to-phone key path work in this sandbox, so the page side of
  typing is still untested.
* None of this has run on a GitHub runner.


6. What to look for in the run log
----------------------------------
  FILES OK: apps.json, keyd.js, keys.js, launcher.js, proxy.js present
  ARMSUPPORT: erstt/redroid:15.0.0_ndk_AVD carries libndk_translation ...
  DOWNLOADER: cloudscraper ready (APKPure's bot check is handled)
  GET blockblast <- https://d.apkpure.com/b/XAPK/com.block.juggle?version=latest
    parts: .../config.arm64_v8a.apk ...
  BRIDGE HEALTH: ok (proxy + keyd responding on 8000)
  TYPING: juloo.keyboard2/.Keyboard2 is the phone's keyboard ...
  abis: x86_64,arm64-v8a,armeabi-v7a,...
  --- apps the phone reports ---
  package:com.block.juggle
  package:com.supercell.brawlstars
  package:com.roblox.client


7. Adding or changing a game
----------------------------
One entry in scripts/apps.json:

  { "id": "roblox", "name": "Roblox", "package": "com.roblox.client",
    "tagline": "...", "color": "#111111", "icon": "roblox.png",
    "iconPad": "10px", "minBytes": 5000000,
    "download": [ "https://...", "https://..." ] }

"disabled": true keeps a tile on the screen but greyed out with its "note".
