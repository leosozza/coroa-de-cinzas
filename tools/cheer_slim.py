#!/usr/bin/env python3
"""Enxuga um clipe extra (cheer.gltf.json) para o jogo: fica só o esqueleto e a animação.

O jogo (loadExtraClip) usa apenas gltf.animations[0] e liga as trilhas pelo nome dos nós (ossos); a malha, o skin, os
materiais e a textura que a Meshy manda junto só pesam no download (~1,3 MB por peça). Este script grava uma versão com
nodes, scenes e animations, sem meshes, skins, materials, textures, images nem samplers de textura, e com o buffer reescrito
só com os bufferViews que os accessors das animações usam. Os nós continuam todos (mesmos nomes, na mesma ordem), então as
trilhas saem com os mesmos nomes e valores. Só a biblioteca padrão do Python.

Uso: python3 tools/cheer_slim.py entrada.gltf.json|entrada.glb [saida.gltf.json]
Sem a saída: sobrescreve a entrada .gltf.json (ou grava <nome>.gltf.json ao lado do .glb).
"""
import base64
import json
import struct
import sys
from pathlib import Path

DROP = ("meshes", "skins", "materials", "textures", "images", "samplers")
DROP_EXT = ("KHR_materials", "KHR_texture", "EXT_texture", "KHR_draco_mesh_compression", "EXT_meshopt", "KHR_mesh", "EXT_mesh")


def read(src: Path):
    data = src.read_bytes()
    if data[:4] == b"glTF":
        _, version, length = struct.unpack("<4sII", data[:12])
        if version != 2:
            raise SystemExit(f"{src}: não é um GLB 2.0")
        off, doc, binary = 12, None, b""
        while off < length:
            clen, ctype = struct.unpack("<I4s", data[off:off + 8])
            chunk = data[off + 8:off + 8 + clen]
            if ctype == b"JSON":
                doc = json.loads(chunk.decode("utf-8"))
            elif ctype == b"BIN\x00":
                binary = chunk
            off += 8 + clen
        if doc is None:
            raise SystemExit(f"{src}: sem bloco JSON")
        return doc, [binary]
    doc = json.loads(data.decode("utf-8"))
    bufs = []
    for b in doc.get("buffers", []):
        uri = b.get("uri", "")
        if not uri.startswith("data:"):
            raise SystemExit(f"{src}: buffer externo ({uri[:40]}); use o .gltf.json com o buffer embutido ou o .glb")
        bufs.append(base64.b64decode(uri.split(",", 1)[1]))
    return doc, bufs


def slim(doc, bufs):
    anims = doc.get("animations") or []
    if not anims:
        raise SystemExit("sem animações: nada a guardar")
    # sem malha não há pesos de morph: canais 'weights' saem (os samplers são renumerados)
    for a in anims:
        chans = [c for c in a["channels"] if c["target"].get("path") != "weights"]
        used = sorted({c["sampler"] for c in chans})
        remap = {old: new for new, old in enumerate(used)}
        a["samplers"] = [a["samplers"][i] for i in used]
        for c in chans:
            c["sampler"] = remap[c["sampler"]]
        a["channels"] = chans
    # accessors das animações (entrada e saída de cada sampler), renumerados na ordem em que aparecem
    acc_ids = []
    for a in anims:
        for s in a["samplers"]:
            for k in ("input", "output"):
                if s[k] not in acc_ids:
                    acc_ids.append(s[k])
    acc_map = {old: new for new, old in enumerate(acc_ids)}
    accessors = [json.loads(json.dumps(doc["accessors"][i])) for i in acc_ids]
    for a in anims:
        for s in a["samplers"]:
            s["input"] = acc_map[s["input"]]
            s["output"] = acc_map[s["output"]]
    # bufferViews usados por esses accessors (inclusive os do sparse): copiados inteiros, alinhados a 4 bytes
    bv_ids = []

    def want(i):
        if i is not None and i not in bv_ids:
            bv_ids.append(i)
    for acc in accessors:
        want(acc.get("bufferView"))
        sp = acc.get("sparse")
        if sp:
            want(sp["indices"]["bufferView"])
            want(sp["values"]["bufferView"])
    out, views, bv_map = bytearray(), [], {}
    for i in bv_ids:
        bv = doc["bufferViews"][i]
        src = bufs[bv["buffer"]]
        start = bv.get("byteOffset", 0)
        chunk = src[start:start + bv["byteLength"]]
        while len(out) % 4:
            out.append(0)
        nv = {"buffer": 0, "byteOffset": len(out), "byteLength": bv["byteLength"]}
        if "byteStride" in bv:
            nv["byteStride"] = bv["byteStride"]
        bv_map[i] = len(views)
        views.append(nv)
        out += chunk
    for acc in accessors:
        if "bufferView" in acc:
            acc["bufferView"] = bv_map[acc["bufferView"]]
        sp = acc.get("sparse")
        if sp:
            sp["indices"]["bufferView"] = bv_map[sp["indices"]["bufferView"]]
            sp["values"]["bufferView"] = bv_map[sp["values"]["bufferView"]]
    # nós sem malha nem skin (os nomes e a hierarquia ficam iguais)
    for n in doc.get("nodes", []):
        for k in ("mesh", "skin", "weights"):
            n.pop(k, None)
    for k in DROP:
        doc.pop(k, None)
    for k in ("extensionsUsed", "extensionsRequired"):
        if k in doc:
            doc[k] = [e for e in doc[k] if not e.startswith(DROP_EXT)]
            if not doc[k]:
                doc.pop(k)
    doc["accessors"] = accessors
    doc["bufferViews"] = views
    doc["buffers"] = [{"byteLength": len(out), "uri": "data:application/octet-stream;base64," + base64.b64encode(bytes(out)).decode()}]
    gen = doc.setdefault("asset", {"version": "2.0"}).get("generator", "")
    if "cheer_slim" not in gen:   # rodar de novo num arquivo já enxuto não repete a marca
        doc["asset"]["generator"] = (gen + " + cheer_slim").strip(" +")
    return doc


def main(argv):
    if not argv:
        raise SystemExit(__doc__)
    src = Path(argv[0])
    dest = Path(argv[1]) if len(argv) > 1 else (src if src.name.endswith(".gltf.json") else src.with_name(src.name[:-4] + ".gltf.json"))
    before = src.stat().st_size
    doc = slim(*read(src))
    dest.write_text(json.dumps(doc, separators=(",", ":")))
    a = doc["animations"][0]
    print(f"{dest} ({before // 1024} KB -> {dest.stat().st_size // 1024} KB; {len(doc['nodes'])} nós, clipe {a.get('name', '')!r} com {len(a['channels'])} canais)")


if __name__ == "__main__":
    main(sys.argv[1:])
