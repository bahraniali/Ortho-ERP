/**
 * Checks a release package's detached Ed25519 signature for the Windows updater (update.ps1,
 * decisions/0368, docs/desktop/contract.md §13.3). It is the installed app's copy
 * (<INSTDIR>\scripts\verify-release.mjs), run by the installed Node: nothing from the package
 * being checked is ever loaded or run.
 *
 *   node verify-release.mjs <package> <signature> <keys.pem> [<keys.pem> ...]
 *
 * The signature is the 64 raw bytes over the whole package (the clinic's `detached_sig` format);
 * the key files hold PEM public keys (the installer's pinned keys and Ortho Core's updates key;
 * update.ps1 passes only files whose ACL lets nobody but SYSTEM and Administrators write them).
 * A missing key file counts as no keys. Prints one word and exits: 0 `ok`, 1 `bad_signature`,
 * 2 `no_trusted_key`, 3 `unreadable`. Dependency-free on purpose: it must run from any Node 22.
 * Never: accept a key that is not Ed25519, or read anything but the files named.
 */
import { createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';

const [pkg, sig, ...keyFiles] = process.argv.slice(2);

function finish(word, code) {
    console.log(word);
    process.exit(code);
}

function ed25519KeysIn(file) {
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch {
        return [];
    }
    const blocks = text.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) ?? [];
    return blocks.flatMap((pem) => {
        try {
            const key = createPublicKey(pem);
            return key.asymmetricKeyType === 'ed25519' ? [key] : [];
        } catch {
            return [];
        }
    });
}

if (!pkg || !sig || keyFiles.length === 0) finish('unreadable', 3);
let bytes;
let signature;
try {
    bytes = fs.readFileSync(pkg);
    signature = fs.readFileSync(sig);
} catch {
    finish('unreadable', 3);
}
const keys = keyFiles.flatMap(ed25519KeysIn);
if (keys.length === 0) finish('no_trusted_key', 2);
if (signature.length !== 64) finish('bad_signature', 1);
const genuine = keys.some((key) => verify(null, bytes, key, signature));
finish(genuine ? 'ok' : 'bad_signature', genuine ? 0 : 1);
