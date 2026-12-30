import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
const cache = new Map();
function fromNpmCmdShim(cmdPath) {
    let text = "";
    try {
        text = readFileSync(cmdPath, "utf8");
    }
    catch {
        return null;
    }
    const match = text.match(/"%dp0%\\([^"]+\.js)"/i) ?? text.match(/"%~dp0%\\([^"]+\.js)"/i);
    if (!match?.[1])
        return null;
    const js = path.join(path.dirname(cmdPath), match[1]);
    if (!existsSync(js))
        return null;
    return { command: process.execPath, prefixArgs: [js] };
}
function lookOnPath(bin) {
    const dirs = (process.env.PATH ?? "").split(path.delimiter);
    const pathext = (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean);
    for (const dir of dirs) {
        const exe = path.join(dir, `${bin}.exe`);
        if (existsSync(exe))
            return { command: exe, prefixArgs: [] };
        const cmd = path.join(dir, `${bin}.cmd`);
        if (existsSync(cmd)) {
            const shim = fromNpmCmdShim(cmd);
            if (shim)
                return shim;
            return { command: cmd, prefixArgs: [] };
        }
        for (const ext of pathext) {
            const candidate = path.join(dir, bin + ext);
            if (existsSync(candidate) && candidate.toLowerCase().endsWith(".exe")) {
                return { command: candidate, prefixArgs: [] };
            }
        }
        const bare = path.join(dir, bin);
        if (existsSync(bare) && !bare.endsWith(".cmd") && !bare.endsWith(".bat")) {
            if (bare.endsWith(".js") || bare.endsWith(".mjs")) {
                return { command: process.execPath, prefixArgs: [bare] };
            }
        }
    }
    if (process.platform === "win32")
        return { command: `${bin}.cmd`, prefixArgs: [] };
    return { command: bin, prefixArgs: [] };
}
export function resolveBin(bin) {
    const hit = cache.get(bin);
    if (hit)
        return hit;
    let resolved;
    if (bin.endsWith(".js") || bin.endsWith(".mjs") || bin.endsWith(".cjs")) {
        resolved = { command: process.execPath, prefixArgs: [bin] };
    }
    else if (path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\")) {
        if (bin.endsWith(".cmd") || bin.endsWith(".bat")) {
            resolved = fromNpmCmdShim(bin) ?? { command: bin, prefixArgs: [] };
        }
        else {
            resolved = { command: bin, prefixArgs: [] };
        }
    }
    else {
        resolved = lookOnPath(bin);
    }
    cache.set(bin, resolved);
    return resolved;
}
