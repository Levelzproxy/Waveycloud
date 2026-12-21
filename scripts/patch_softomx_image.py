#!/usr/bin/env python3
# Overwrite a file inside an ext4 image in place, without allocating new blocks
# (Waydroid's vendor.img can be 100% full, so `cp` into a mounted image fails).
# Uses debugfs to list the existing data blocks; the replacement must be <= size.
import re, subprocess, sys, os

img, path_in_img, patched = sys.argv[1], sys.argv[2], sys.argv[3]
hdr = subprocess.run(['dumpe2fs', '-h', img], capture_output=True, text=True).stdout
m = re.search(r'Block size:\s+(\d+)', hdr)
if not m:
    print('IMGPATCH: cannot read block size')
    sys.exit(1)
bs = int(m.group(1))
res = subprocess.run(['debugfs', '-R', 'blocks ' + path_in_img, img], capture_output=True, text=True)
blocks = []
for tok in res.stdout.split():
    if tok.isdigit():
        blocks.append(int(tok))
data = open(patched, 'rb').read()
need = (len(data) + bs - 1) // bs
print('IMGPATCH: bs=%d blocks=%d need=%d size=%d' % (bs, len(blocks), need, len(data)))
if len(blocks) < need or need == 0:
    print('IMGPATCH: not enough blocks or empty file')
    sys.exit(1)
with open(img, 'r+b') as f:
    for i in range(need):
        chunk = data[i * bs:(i + 1) * bs]
        f.seek(blocks[i] * bs)
        f.write(chunk)
print('IMGPATCH: wrote %d blocks in place' % need)
