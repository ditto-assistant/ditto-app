"""HTTP CONNECT proxy for DITTO-296 QA that can abort the live provider tunnel.

The backend dials Gemini Live through HTTPS_PROXY, so this sees TLS tunnels only:
host, age and byte counts. Control (localhost:CTRL_PORT, plain HTTP GET):
  /status                 list tunnels
  /arm?after=N            abort the live tunnel once N more downstream bytes
                          arrive (mid-answer: provider is streaming audio)
  /kill                   abort the live tunnel now (idle: quiet resume)
Abort = RST via SO_LINGER 0 on the backend-facing socket, so the backend's
Receive fails with a transport error rather than a clean close.
"""
import asyncio, json, socket, struct, sys, time

PORT, CTRL_PORT = int(sys.argv[1]), int(sys.argv[2])
LIVE_HOST = "generativelanguage.googleapis.com"
tunnels = {}
seq = 0
arm = None  # bytes remaining before abort
arm_target = None  # tunnel id the armed budget counts


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def live_tunnels():
    # The Live socket is the long-lived tunnel to the API host.
    return [t for t in tunnels.values() if t["host"] == LIVE_HOST and time.time() - t["start"] > 3]


def abort(t, why):
    w = t["client_w"]
    sock = w.get_extra_info("socket")
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    except OSError:
        pass
    w.transport.abort()
    t["up_w"].transport.abort()
    log(f"ABORT tunnel#{t['id']} {why} age={time.time()-t['start']:.1f}s down={t['down']} up={t['up']}")


async def pipe(r, w, t, key):
    global arm
    try:
        while data := await r.read(65536):
            t[key] += len(data)
            w.write(data)
            await w.drain()
            if key == "down" and arm is not None and t["id"] == arm_target:
                arm -= len(data)
                if arm <= 0:
                    arm = None
                    abort(t, "armed-mid-stream")
                    return
    except Exception:
        pass
    finally:
        try:
            w.close()
        except Exception:
            pass


async def handle(cr, cw):
    global seq
    line = await cr.readline()
    while (await cr.readline()) not in (b"\r\n", b""):
        pass
    parts = line.decode().split()
    if len(parts) < 2 or parts[0] != "CONNECT":
        cw.close()
        return
    host, _, port = parts[1].rpartition(":")
    try:
        ur, uw = await asyncio.open_connection(host, int(port))
    except Exception as e:
        cw.write(b"HTTP/1.1 502 Bad Gateway\r\n\r\n")
        cw.close()
        return
    cw.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
    seq += 1
    t = dict(id=seq, host=host, start=time.time(), up=0, down=0, client_w=cw, up_w=uw)
    tunnels[seq] = t
    if host == LIVE_HOST:
        log(f"open tunnel#{seq} {host}")
    await asyncio.gather(pipe(cr, uw, t, "up"), pipe(ur, cw, t, "down"))
    tunnels.pop(t["id"], None)
    if host == LIVE_HOST:
        log(f"closed tunnel#{t['id']} age={time.time()-t['start']:.1f}s down={t['down']}")


async def ctrl(r, w):
    global arm, arm_target
    req = (await r.readline()).decode().split()
    while (await r.readline()) not in (b"\r\n", b""):
        pass
    path = req[1] if len(req) > 1 else "/"
    out = {}
    if path.startswith("/arm"):
        raw = path.split("after=", 1)[1] if "after=" in path else "20000"
        lt = live_tunnels()
        try:
            budget = int(raw)
        except ValueError:
            out["error"] = f"invalid after={raw!r}"
        else:
            if not lt:
                out["error"] = "no live tunnel to arm"
            else:
                # During a context rotation or recovery two Live tunnels can be
                # open; the newest one carries the current stream.
                arm, arm_target = budget, max(t["id"] for t in lt)
                log(f"ARMED tunnel#{arm_target} after {arm} downstream bytes")
                out["armed"], out["target"] = arm, arm_target
    elif path.startswith("/kill"):
        lt = live_tunnels()
        for t in lt:
            abort(t, "manual")
        out["killed"] = len(lt)
    out["tunnels"] = [dict(id=t["id"], host=t["host"], age=round(time.time() - t["start"]), down=t["down"], up=t["up"]) for t in tunnels.values() if t["host"] == LIVE_HOST]
    body = json.dumps(out).encode()
    w.write(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n" % len(body) + body)
    await w.drain()
    w.close()


async def main():
    await asyncio.start_server(handle, "127.0.0.1", PORT)
    await asyncio.start_server(ctrl, "127.0.0.1", CTRL_PORT)
    log(f"proxy :{PORT} ctrl :{CTRL_PORT}")
    await asyncio.Event().wait()


asyncio.run(main())
