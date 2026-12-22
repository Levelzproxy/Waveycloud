#!/usr/bin/env python3
# Patch libstagefright_softomx.so so the SoftVideoEncoderOMXComponent CHECK on
# OMX_IndexParamPortDefinition (mColorFormat planar/semiplanar) never fires.
# Waydroid's image uses ro.hardware.egl=angle, while the check is only skipped
# for ro.hardware.egl=mesa, so surface-input H.264 encoding (scrcpy) aborts.
import re, subprocess, struct, sys

so = sys.argv[1] if len(sys.argv) > 1 else '/tmp/softomx.so'
out_so = sys.argv[2] if len(sys.argv) > 2 else '/tmp/softomx_patched.so'
dis = subprocess.run(['objdump', '-d', '-M', 'intel', so], capture_output=True, text=True).stdout
if not dis:
    print('PATCH: no objdump output')
    sys.exit(1)
func_re = re.compile(r'^([0-9a-fA-F]+) <([^>]+)>:$')
insn_re = re.compile(r'^\s*([0-9a-fA-F]+):\s+((?:[0-9a-fA-F]{2} )+)\s*(\S+)\s*(.*)$')
cur = None
funcs = {}
for line in dis.splitlines():
    m = func_re.match(line)
    if m:
        cur = m.group(2)
        funcs[cur] = []
        continue
    if cur is None:
        continue
    m = insn_re.match(line)
    if not m:
        continue
    funcs[cur].append((int(m.group(1), 16), m.group(2).split(), m.group(3), m.group(4).strip()))
cands = [k for k in funcs if 'SoftVideoEncoderOMXComponent' in k and 'internalGetParameter' in k]
print('PATCH: funcs', cands)
if not cands:
    for k in funcs:
        if 'SoftVideoEncoder' in k or 'internalGetParameter' in k:
            print('PATCH: sym', k)
    sys.exit(1)
insns = funcs[cands[0]]
ci = None
for i, (a, raw, mn, op) in enumerate(insns):
    if mn == 'call' and '__android_log_assert' in op:
        ci = i
        break
if ci is None:
    print('PATCH: no call __android_log_assert in function')
    for (a2, raw2, mn2, op2) in insns:
        print('PATCH: INS', hex(a2), mn2, op2)
    sys.exit(1)
ca, craw = insns[ci][0], len(insns[ci][1])
cend = ca + craw
print('PATCH: assert call at', hex(ca), insns[ci][3])
patch = None
addr_idx = {a: i for i, (a, raw, mn, op) in enumerate(insns)}


def is_log_assert_entry(tgt):
    """True if the first call after tgt is __android_log_assert (not abort)."""
    idx = addr_idx.get(tgt)
    if idx is None:
        return False
    for k in range(idx, min(len(insns), idx + 16)):
        if insns[k][2] == 'call':
            return '__android_log_assert' in insns[k][3]
    return False


def is_stackfail_target(tgt):
    idx = addr_idx.get(tgt)
    if idx is None:
        return False
    for k in range(idx, min(len(insns), idx + 4)):
        if insns[k][2] == 'call' and '__stack_chk_fail' in insns[k][3]:
            return True
    return False


# Case A: a conditional jump right before the assert block that jumps INTO the
# assert block (mismatch -> abort). NOP it so execution falls through to the
# good path (which computes nBufferSize and returns normally).
for i in range(ci - 1, max(-1, ci - 200), -1):
    a, raw, mn, op = insns[i]
    if mn == 'jmp' or not mn.startswith('j'):
        continue
    m2 = re.match(r'([0-9a-fA-F]+)', op)
    if not m2:
        continue
    tgt = int(m2.group(1), 16)
    if a < tgt <= ca and ca - tgt <= 64 and not is_stackfail_target(tgt) and is_log_assert_entry(tgt):
        patch = ('nop', i, tgt)
        break
if patch is None:
    # Case B: a conditional jump that jumps over the assert block to the good path.
    for i in range(ci - 1, max(-1, ci - 200), -1):
        a, raw, mn, op = insns[i]
        if mn == 'jmp' or not mn.startswith('j'):
            continue
        m2 = re.match(r'([0-9a-fA-F]+)', op)
        if not m2:
            continue
        tgt = int(m2.group(1), 16)
        if cend <= tgt <= cend + 64 and not is_stackfail_target(tgt):
            patch = ('jmp', i, tgt)
            break
if patch is None:
    print('PATCH: no safe jcc found - NOT patching')
    for (a2, raw2, mn2, op2) in insns:
        print('PATCH: INS', hex(a2), mn2, op2)
    sys.exit(1)
kind, idx, tgt = patch
a, raw, mn, op = insns[idx]
print('PATCH: chosen', kind, hex(a), mn, op)
rl = subprocess.run(['readelf', '-l', '-W', so], capture_output=True, text=True).stdout
segs = []
for line in rl.splitlines():
    m = re.match(r'\s*LOAD\s+0x([0-9a-fA-F]+)\s+0x([0-9a-fA-F]+)\s+0x[0-9a-fA-F]+\s+0x([0-9a-fA-F]+)', line)
    if m:
        segs.append((int(m.group(1), 16), int(m.group(2), 16), int(m.group(3), 16)))


def foff(v):
    for off, va, fsz in segs:
        if va <= v < va + fsz:
            return off + (v - va)
    return None


data = bytearray(open(so, 'rb').read())
if kind == 'jmp':
    o = foff(a)
    b = bytes(data[o:o + 6])
    print('PATCH: bytes', b.hex())
    if 0x70 <= b[0] <= 0x7f:
        data[o] = 0xEB
    elif b[0] == 0x0F and 0x80 <= b[1] <= 0x8F:
        rel = tgt - (a + 5)
        data[o] = 0xE9
        data[o + 1:o + 5] = struct.pack('<i', rel)
    else:
        print('PATCH: unexpected jcc opcode')
        sys.exit(1)
else:
    o = foff(a)
    n = len(insns[idx][1])
    for k in range(n):
        data[o + k] = 0x90
open(out_so, 'wb').write(bytes(data))
print('PATCH: wrote', out_so, 'size', len(data))
