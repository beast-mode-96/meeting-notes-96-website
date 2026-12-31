// Sealed local auto-save for Meeting Notes 96.
//
// The current meeting is never written to localStorage as plaintext.
// It is AES-GCM sealed with a random device key that is generated
// non-extractable and kept in IndexedDB, so a localStorage dump (or a
// backup/screenshot of it) contains ciphertext only. Honest limit:
// any script running on this origin can ask the browser to use the
// key, so this is at-rest sealing, not the device+fingerprint 96 key
// wrapping that remains the production gate for .mn96 files.
//
// Backward compatibility: saves written by older versions are plain
// JSON meeting objects. parseAutosave() reports them as "legacy" so
// the app can load them once and immediately re-seal them, replacing
// the plaintext copy.

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", {fatal:true});
const MAX_BYTES=2*1024*1024;
const validMeeting = v => v && typeof v === "object" && !Array.isArray(v) && ["title","notes","transcript"].every(k=>v[k]===undefined||typeof v[k]==="string") && ["summary","decisions","actions","details"].every(k=>v[k]===undefined||(Array.isArray(v[k])&&v[k].every(x=>typeof x==="string")));

export const AUTOSAVE_FORMAT = "mn96-autosave";

function b64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function createDeviceKey() {
  return crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false, // non-extractable: the key bytes never leave the browser
    ["encrypt", "decrypt"]
  );
}

export async function sealAutosave(meeting, key) {
  if (!key || key.type!=="secret" || key.extractable!==false || key.algorithm?.name!=="AES-GCM" || key.algorithm?.length!==256 || !validMeeting(meeting)) throw new Error("sealed auto-save key or meeting unavailable");
  const plain=enc.encode(JSON.stringify(meeting));
  if (plain.length>MAX_BYTES) throw new Error("meeting too large");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, plain));
  return JSON.stringify({
    format: AUTOSAVE_FORMAT,
    version: 1,
    iv: b64(iv),
    data: b64(cipher),
    updatedAt: new Date().toISOString(),
  });
}

export async function openAutosave(text, key) {
  const parsed = parseAutosave(text);
  if (parsed.kind !== "sealed") throw new Error("No sealed auto-save to open");
  if (!key) throw new Error("sealed auto-save key unavailable");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(parsed.envelope.iv) },
    key,
    unb64(parsed.envelope.data)
  );
  const value=JSON.parse(dec.decode(plain));
  if(!validMeeting(value)) throw new Error("Invalid meeting");
  return value;
}

// Classify a stored auto-save value without decrypting it.
export function parseAutosave(text) {
  if (!text) return { kind: "empty" };
  if (typeof text!=="string" || text.length>Math.ceil((MAX_BYTES+1024)*4/3)) return {kind:"invalid"};
  let value;
  try { value = JSON.parse(text); } catch { return { kind: "invalid" }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { kind: "invalid" };
  if (value.format === AUTOSAVE_FORMAT) {
    if (Object.keys(value).length!==5 || !["format","version","iv","data","updatedAt"].every(k=>Object.hasOwn(value,k)) || typeof value.updatedAt!=="string" || value.version !== 1 || typeof value.iv !== "string" ||
        typeof value.data !== "string" || !/^[A-Za-z0-9+/]{16}$/.test(value.iv) || value.data.length < 24 || value.data.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)) return { kind: "invalid" };
    return { kind: "sealed", envelope: value };
  }
  // Legacy plaintext save: a bare meeting object from an older version.
  if (validMeeting(value) && ("title" in value || "notes" in value || "transcript" in value)) {
    return { kind: "legacy", meeting: value };
  }
  return { kind: "invalid" };
}

// Browser-only: fetch the device key from IndexedDB, creating it on
// first use. Rejects when IndexedDB is unavailable so the caller can
// refuse to fall back to plaintext.
export function getOrCreateDeviceKey() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const open = indexedDB.open("meeting-notes-96", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error || new Error("IndexedDB open failed"));
    open.onsuccess = async () => {
      const db = open.result;
      db.onversionchange=()=>db.close();
      try {
        // Candidate key generation runs outside the IDB transaction. Re-read
        // within one serialized readwrite transaction and only add if absent.
        const candidate = await createDeviceKey();
        const tx = db.transaction("keys","readwrite");
        const store = tx.objectStore("keys");
        let chosen;
        const read=store.get("autosave-device-key-v1");
        read.onsuccess=()=>{
          chosen=read.result||candidate;
          if (!read.result) store.add(candidate,"autosave-device-key-v1");
        };
        tx.oncomplete=()=>{db.close();resolve(chosen);};
        tx.onabort=()=>{db.close();reject(tx.error||new Error("Device key transaction aborted"));};
      } catch (e) {db.close();reject(e);}
    };
  });
}
