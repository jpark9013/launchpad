// @ts-check
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openBrowser } from "../server/tryout.ts";

/**
 * Makes the asset kit that games pick their models and sounds from: node scripts/assets.mjs <work folder>
 * Needs a Mac (afconvert), Chrome and a signed-in `gh`. It writes assets.tar.gz and its checksum; server/assets.ts names both.
 * Every source is CC0, checked by hand and pinned to the commit that was checked. Never add one without reading its licence.
 */
const PACKS = /** @type {const} */ ([
  // [folder, repo, commit, models inside it, words that fit all of it]
  ["adventurers", "KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0", "672074b73ba276876a19e8816ecdc5241817ab47", ["addons/kaykit_character_pack_adventures/Characters/gltf", "addons/kaykit_character_pack_adventures/Assets/gltf"], "fantasy medieval hero player weapon"],
  ["skeletons", "KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0", "15b62b9bad122f72926c10fb14d622c73819fa54", ["addons/kaykit_character_pack_skeletons/Characters/gltf", "addons/kaykit_character_pack_skeletons/Assets/gltf"], "fantasy enemy monster undead horror weapon"],
  ["dungeon", "KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0", "b0ca9bd96a8072ab36a3a5464f00ed1e06a16d07", ["addons/kaykit_dungeon_remastered/Assets/gltf"], "fantasy medieval castle dungeon inside"],
  ["city", "KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0", "63976910ca04d16f0fc531b9c614244be8128713", ["addons/kaykit_city_builder_bits/Assets/gltf"], "modern town street city outside"],
  ["medieval", "KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0", "84fa4e91af6a88989be7c99e0891cede11f2ca38", ["addons/kaykit_medieval_hexagon_pack/Assets/gltf"], "medieval hexagon strategy board map outside nature"],
  ["prototype", "KayKit-Game-Assets/KayKit-Prototype-Bits-1.0", "bb159596f4f5106b663741d002c8eb45c80c0f41", ["addons/kaykit_prototype_bits/Assets/gltf"], "blockout plain level arena training"],
  ["restaurant", "KayKit-Game-Assets/KayKit-Restaurant-Bits-1.0", "153c8a7535b48237854cb54ff6890679f8c574d1", ["addons/kaykit_restaurant_bits/Assets/gltf"], "kitchen food cooking restaurant inside"],
  ["space", "KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0", "6dfbcac9927d06283752c4defd4882cfe0d29666", ["addons/kaykit_space_base_bits/Assets/gltf"], "space base planet science fiction outside"],
  ["halloween", "KayKit-Game-Assets/KayKit-Halloween-Bits-1.0", "6dc69bf6b2fa766a985754f35ec6a0324090e6c6", ["addons/kaykit_halloween_bits/Assets/gltf"], "halloween horror graveyard spooky outside"],
  ["furniture", "KayKit-Game-Assets/KayKit-Furniture-Bits-1.0", "96d5930a8dbdb363409bbc2d3341718b00e17c9c", ["addons/kaykit_furniture_bits/Assets/gltf"], "furniture house home room inside"],
  ["shooter", "KenneyNL/Starter-Kit-FPS", "185fd2326d74a5cf858cffc616f87cf9696f9cc0", ["models"], "gun weapon platform"],
  ["racing", "KenneyNL/Starter-Kit-Racing", "2f2e5f2646dda89cb21d4e8539bab60c6e955dc8", ["models"], "car vehicle driving race track"],
  ["town", "KenneyNL/Starter-Kit-City-Builder", "4535092b740b378b700efd9df9e27a631815b84a", ["models"], "city builder town road building"],
  ["platformer", "KenneyNL/Starter-Kit-3D-Platformer", "3fa8a04b1c01ab23db43123d4ce814a34c3fc7f0", ["models"], "jump run platform collect"],
  ["arena", "KenneyNL/Starter-Kit-Basic-Scene", "a6927e66ff8dd8e173660ce4825abe773c65f683", ["sample/Mini Arena/Models/GLB format"], "arena battle character fight"],
]);
/** Kenney's sounds come with the kits above; these were all made by code. */
const EFFECTS = ["effects", "wyzowl/sfx-kit", "92780e7ab0cdfb557497a988089c47f46e8c7412"];
/** What a character needs in most games. A model with every pose it comes with is ten times the size. */
const MOVES = /^(Idle|Unarmed_Idle|2H_Melee_Idle|Idle_Combat|Walking_A|Walking_Backwards|Running_A|Running_Strafe_(Left|Right)|Jump_(Start|Idle|Land|Full_Short)|Dodge_(Forward|Left|Right)|1H_Melee_Attack_(Chop|Slice_Horizontal)|2H_Melee_Attack_(Chop|Spin)|1H_Ranged_(Aiming|Shoot|Reload)|2H_Ranged_(Aiming|Shoot)|Unarmed_Melee_Attack_(Punch_A|Kick)|Spellcast_(Shoot|Raise)|Block|Blocking|Block_Hit|Hit_[AB]|Death_[AB]|Cheer|Interact|PickUp|Throw|Use_Item|Sit_Floor_Idle|Sit_Chair_Idle|Taunt|Spawn_Ground|Skeletons_Awaken_Floor)$/;

const work = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Say which folder to work in.");
const out = path.join(work, "assets");
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "thumbs"), { recursive: true });

/** @param {string} name @param {string} repo @param {string} commit */
function fetchRepo(name, repo, commit) {
  const dir = path.join(work, "from", `${name}-${commit.slice(0, 8)}`);
  if (existsSync(dir)) return dir;
  const data = execFileSync("gh", ["api", `repos/${repo}/tarball/${commit}`], { maxBuffer: 1 << 30 });
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xzf", "-", "--strip-components", "1", "-C", dir], { input: data });
  return dir;
}

const tools = path.join(work, "tools");
if (!existsSync(path.join(tools, "node_modules"))) {
  mkdirSync(tools, { recursive: true });
  writeFileSync(path.join(tools, "package.json"), '{"private":true}');
  execFileSync("npm", ["install", "--ignore-scripts", "three@0.188.0", "@gltf-transform/core@4", "@gltf-transform/extensions@4", "@gltf-transform/functions@4"], { cwd: tools, stdio: "inherit" });
}
const need = (/** @type {string} */ name) => import(pathToFileURL(createRequire(path.join(tools, "x.js")).resolve(name)).href);
const [{ NodeIO }, { ALL_EXTENSIONS }, { dedup, prune, resample, weld, quantize }] = await Promise.all(["@gltf-transform/core", "@gltf-transform/extensions", "@gltf-transform/functions"].map(need));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** A model whose pictures lie beside it, since a whole pack shares one. @param {Uint8Array} glb @param {(png: Buffer) => string} place */
function apart(glb, place) {
  const b = Buffer.from(glb), size = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + size).toString()), bin = b.subarray(28 + size);
  const gone = new Set();
  for (const i of json.images ?? []) {
    if (i.bufferView === undefined) continue;
    const v = json.bufferViews[i.bufferView];
    gone.add(i.bufferView);
    i.uri = place(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    delete i.bufferView;
    delete i.mimeType;
  }
  const chunks = /** @type {Buffer[]} */ ([]), to = new Map();
  let at = 0;
  json.bufferViews = json.bufferViews.filter((/** @type {any} */ v, /** @type {number} */ i) => {
    if (gone.has(i)) return false;
    to.set(i, to.size);
    const data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength), pad = (4 - (data.length % 4)) % 4;
    v.byteOffset = at;
    chunks.push(data, Buffer.alloc(pad));
    at += data.length + pad;
    return true;
  });
  const move = (/** @type {any} */ o) => { if (o && typeof o === "object") for (const k of Object.keys(o)) if (k === "bufferView") o[k] = to.get(o[k]); else move(o[k]); };
  for (const k of Object.keys(json)) if (k !== "bufferViews") move(json[k]);
  json.buffers[0].byteLength = at;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write("glTF"); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(at, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, ...chunks]);
}

/** "building_castle_blue.gltf.glb" to "building-castle-blue". @param {string} file */
const nameOf = (file) => path.basename(file).replace(/(\.gltf)?\.(glb|gltf)$/, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** @type {any[]} */
const index = [];
const licences = ["Everything here is CC0 1.0 (public domain): https://creativecommons.org/publicdomain/zero/1.0/\nNobody has to be credited. These are the people who made it and where it came from.\n"];

for (const [pack, repo, commit, folders, words] of PACKS) {
  const from = fetchRepo(pack, repo, commit);
  const dir = path.join(out, "models", pack);
  mkdirSync(dir, { recursive: true });
  licences.push(`${pack}: ${repo.startsWith("Kenney") ? "Kenney (kenney.nl)" : "Kay Lousberg (kaylousberg.com)"}, https://github.com/${repo} at ${commit}`);
  /** @type {Map<string, string>} */
  const pictures = new Map();
  const files = folders.flatMap((f) => readdirSync(path.join(from, f), { recursive: true, encoding: "utf8" }).filter((n) => /\.(glb|gltf)$/.test(n)).map((n) => path.join(from, f, n)));
  for (const file of files) {
    const name = nameOf(file);
    // The same thing in four colours is one thing and a colour to pick, except for the sides in a strategy game.
    if (index.some((x) => x.id === `${pack}/${name}`)) continue;
    const doc = await io.read(file);
    for (const a of doc.getRoot().listAnimations()) if (/^(adventurers|skeletons)$/.test(pack) && !MOVES.test(a.getName())) a.dispose();
    await doc.transform(prune({ keepLeaves: true, keepAttributes: false }), dedup(), resample(), weld(), quantize({ quantizePosition: 14 }));
    const glb = apart(await io.writeBinary(doc), (png) => {
      const key = createHash("sha256").update(png).digest("hex");
      if (!pictures.has(key)) {
        pictures.set(key, `${pictures.size ? `colors-${pictures.size + 1}` : "colors"}.png`);
        writeFileSync(path.join(dir, /** @type {string} */ (pictures.get(key))), png);
      }
      return /** @type {string} */ (pictures.get(key));
    });
    writeFileSync(path.join(dir, `${name}.glb`), glb);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    index.push({ id: `${pack}/${name}`, kind: "model", words, file: `models/${pack}/${name}.glb`, needs: (json.images ?? []).map((/** @type {any} */ i) => `models/${pack}/${i.uri}`), bytes: glb.length, clips: (json.animations ?? []).map((/** @type {any} */ a) => a.name), parts: (json.nodes ?? []).filter((/** @type {any} */ n) => n.mesh !== undefined).map((/** @type {any} */ n) => n.name).filter(Boolean) });
  }
}

const browser = await openBrowser();
if (!browser) throw new Error("There's no browser to take the pictures with.");
const three = path.join(tools, "node_modules", "three");
const server = createServer((q, r) => {
  const url = decodeURIComponent(new URL(q.url ?? "/", "http://x").pathname);
  const file = url.startsWith("/three/") ? path.join(three, url.slice(7)) : url.startsWith("/from/") ? path.join(work, url) : path.join(out, url);
  if (url === "/") return void r.setHeader("content-type", "text/html").end('<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><body style="margin:0">');
  if (!existsSync(file)) return void r.writeHead(404).end();
  r.setHeader("content-type", file.endsWith(".js") ? "text/javascript" : "application/octet-stream").end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;

/** Measures each model and takes its picture. */
const page = await browser.newPage();
page.on("pageerror", (e) => console.error(e.message));
await page.goto(base);
await page.evaluate(async () => {
  const from = (/** @type {string} */ name) => import(name); // the page knows where these are, not this file
  const T = await from("three"), { GLTFLoader } = await from("three/addons/loaders/GLTFLoader.js");
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(192, 192);
  const loader = new GLTFLoader();
  /** @type {any} */ (window).shoot = async (/** @type {string} */ url, /** @type {boolean} */ still) => {
    const { scene: thing, animations } = await loader.loadAsync(url);
    const scene = new T.Scene();
    scene.background = new T.Color(0xe9edf2);
    scene.add(thing, new T.HemisphereLight(0xffffff, 0x8899aa, 2.2));
    const sun = new T.DirectionalLight(0xffffff, 2.2);
    sun.position.set(3, 6, 5);
    scene.add(sun);
    thing.updateMatrixWorld(true);
    let tris = 0;
    thing.traverse((/** @type {any} */ o) => { if (o.isMesh) tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; });
    const box = new T.Box3().setFromObject(thing, true), size = box.getSize(new T.Vector3()), mid = box.getCenter(new T.Vector3());
    const pose = animations.find((/** @type {any} */ a) => /^idle$/i.test(a.name));
    if (pose && !still) { const m = new T.AnimationMixer(thing); m.clipAction(pose).play(); m.update(0.3); }
    const camera = new T.PerspectiveCamera(30, 1, 0.01, 1000), r = Math.max(size.length() / 2, 0.01);
    camera.position.set(mid.x + r * 2.4, mid.y + r * 1.9, mid.z + r * 2.9);
    camera.lookAt(mid);
    renderer.render(scene, camera);
    return { size: size.toArray().map((/** @type {number} */ n) => Math.round(n * 100) / 100), base: Math.round(box.min.y * 100) / 100, tris: Math.round(tris), jpeg: renderer.domElement.toDataURL("image/jpeg", 0.8).split(",")[1] };
  };
});
for (const x of index) {
  const { jpeg, ...told } = await page.evaluate((f) => /** @type {any} */ (window).shoot(`/${f}`), x.file);
  Object.assign(x, told);
  writeFileSync(path.join(out, "thumbs", `${x.id.replace("/", "--")}.jpg`), Buffer.from(jpeg, "base64"));
}

/** Every phone can play AAC; the sources are Ogg and WAV. @param {string} wav @param {string} to */
const aac = (wav, to) => execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-c", "1", "-b", "64000", wav, to]);
mkdirSync(path.join(out, "sounds"), { recursive: true });
const wav = path.join(work, "sound.wav");
/** @param {string} id @param {string} words @param {number} seconds */
const heard = (id, words, seconds) => index.push({ id: `sounds/${id}`, kind: "sound", words, file: `sounds/${id}.m4a`, needs: [], bytes: statSync(path.join(out, "sounds", `${id}.m4a`)).size, seconds: Math.round(seconds * 100) / 100 });
for (const [pack, , commit, , words] of PACKS) {
  const from = path.join(work, "from", `${pack}-${commit.slice(0, 8)}`);
  for (const f of readdirSync(from, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".ogg"))) {
    const id = `${pack}-${path.basename(f, ".ogg").replaceAll("_", "-")}`;
    const { data, seconds } = await page.evaluate(async (url) => {
      const a = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer());
      const n = a.length, v = new DataView(new ArrayBuffer(44 + n * 2)), w = (/** @type {number} */ o, /** @type {string} */ s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
      const all = Array.from({ length: a.numberOfChannels }, (_, c) => a.getChannelData(c));
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, all.reduce((s, c) => s + c[i], 0) / all.length)) * 32767, true);
      let s = ""; const b = new Uint8Array(v.buffer); for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      return { data: btoa(s), seconds: a.duration };
    }, `/from/${path.basename(from)}/${f}`);
    writeFileSync(wav, Buffer.from(data, "base64"));
    aac(wav, path.join(out, "sounds", `${id}.m4a`));
    heard(id, words, seconds);
  }
}
const effects = fetchRepo(EFFECTS[0], EFFECTS[1], EFFECTS[2]);
licences.push(`sounds: the ones named after a pack are Kenney's, from the same place. The rest are SFX Kit by Wyzowl, https://github.com/${EFFECTS[1]} at ${EFFECTS[2]}`);
const said = new Map(JSON.parse(readFileSync(path.join(effects, "sounds.json"), "utf8")).sounds.map((/** @type {any} */ s) => [s.id, s]));
for (const f of readdirSync(effects, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".wav"))) {
  const id = path.basename(f, ".wav"), about = said.get(id);
  aac(path.join(effects, f), path.join(out, "sounds", `${id}.m4a`));
  heard(id, [path.basename(path.dirname(f)).replaceAll("-", " "), about?.description, ...(about?.tags ?? [])].filter(Boolean).join(" "), about?.duration ?? (statSync(path.join(effects, f)).size - 44) / 144000);
}
rmSync(wav, { force: true });
await browser.close();
server.close();

writeFileSync(path.join(out, "index.json"), JSON.stringify(index));
writeFileSync(path.join(out, "LICENSES.txt"), `${licences.join("\n")}\n`);
const file = path.join(work, "assets.tar.gz");
execFileSync("tar", ["-czf", file, "-C", out, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
console.log(`${index.filter((x) => x.kind === "model").length} models and ${index.filter((x) => x.kind === "sound").length} sounds, ${(statSync(file).size / 1e6).toFixed(1)} MB\nsha256 ${createHash("sha256").update(readFileSync(file)).digest("hex")}`);
