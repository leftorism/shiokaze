"""
Fetch CC0 3D base meshes (.gltf + .bin geometry only, skipping heavy PBR textures)
from Poly Haven's public CC0 API into .blender-tmp/cc0_cache/ for Blender 4.5.9
gouache kitbashing & vertex-color remeshing, and generate THIRD_PARTY_CC0_MODELS.md.
"""
from __future__ import annotations
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.blender-tmp' / 'cc0_cache'
ATTRIBUTION_MD = ROOT / 'THIRD_PARTY_CC0_MODELS.md'

ASSETS = [
    ('boulder_01', 'Natural sculpted boulder base for seasonal cliffs & mossy cairns'),
    ('coast_rocks_01', 'Coastal sea-stack & reef rock cluster base'),
    ('coast_land_rocks_02', 'Layered inland mountain & gorge rock base'),
    ('fir_tree_01', 'Alpine conifer base adapted into Zao Juhyo snow-pine flora'),
    ('jacaranda_tree', 'Spreading organic trunk & bough base for Mother-Sakura & Momiji trees'),
    ('fern_02', 'Forest floor fern cluster base'),
    ('dead_tree_trunk', 'Hollow weathered trunk base for hidden Wind-Dew fruit nooks'),
    ('Lantern_01', 'Classic lantern cage base adapted for Ginzan Onsen gas-lamps'),
    ('modular_wooden_pier', 'Weathered timber pier & beam joinery reference mesh'),
]

HEADERS = {'User-Agent': 'ShiokazeSanctuaryBuilder/3.0 (CC0-Asset-Pipeline)'}


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.read()


def strip_gltf_textures(gltf_data: dict) -> dict:
    """Keep meshes, nodes, scenes, buffers, bufferViews, accessors; strip PBR texture refs
    so Blender imports clean geometry without missing external JPG warnings."""
    cleaned = dict(gltf_data)
    for key in ('textures', 'images', 'samplers'):
        cleaned.pop(key, None)
    if 'materials' in cleaned:
        cleaned['materials'] = [{'name': m.get('name', 'CC0Base')} for m in cleaned['materials']]
    return cleaned


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest: list[dict] = []

    for asset_id, usage in ASSETS:
        asset_dir = CACHE / asset_id
        asset_dir.mkdir(parents=True, exist_ok=True)
        info = json.loads(fetch_bytes(f'https://api.polyhaven.com/info/{asset_id}').decode('utf-8'))
        files = json.loads(fetch_bytes(f'https://api.polyhaven.com/files/{asset_id}').decode('utf-8'))
        gltf_entry = files['gltf']['1k']['gltf']
        gltf_url = gltf_entry['url']
        gltf_path = asset_dir / f'{asset_id}.gltf'

        raw_gltf = json.loads(fetch_bytes(gltf_url).decode('utf-8'))
        includes = gltf_entry.get('include', {})
        bin_files = []
        for rel_name, meta in includes.items():
            if rel_name.endswith('.bin'):
                target = asset_dir / Path(rel_name).name
                if not target.exists() or target.stat().st_size != meta.get('size', -1):
                    data = fetch_bytes(meta['url'])
                    target.write_bytes(data)
                bin_files.append((target.name, target.stat().st_size))

        # Ensure buffer URIs point to local .bin filename
        for buf in raw_gltf.get('buffers', []):
            if 'uri' in buf:
                buf['uri'] = Path(buf['uri']).name

        cleaned_gltf = strip_gltf_textures(raw_gltf)
        gltf_path.write_text(json.dumps(cleaned_gltf, indent=2), encoding='utf-8')

        authors = ', '.join(info.get('authors', {}).keys()) or 'Poly Haven Contributors'
        record = {
            'id': asset_id,
            'name': info.get('name', asset_id),
            'authors': authors,
            'license': 'CC0 1.0 Universal (Public Domain)',
            'source': f'https://polyhaven.com/a/{asset_id}',
            'usage': usage,
            'gltf': str(gltf_path.relative_to(ROOT)).replace('\\', '/'),
            'bins': bin_files,
        }
        manifest.append(record)
        print(f"[CC0] Ready: {asset_id} ({authors}) -> {bin_files}")

    (CACHE / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding='utf-8')

    lines = [
        '# Third-Party CC0 3D Model Attributions',
        '',
        'Although CC0 1.0 Universal (Public Domain) does not legally require attribution, we gratefully credit the following open-source 3D base meshes from [Poly Haven](https://polyhaven.com/models) that were kitbashed, decimated, and repainted into our Ghibli gouache vertex-color pipeline in Blender 4.5.9:',
        '',
        '| Asset ID | Original Title | Author(s) | License | In-Game Adaptation |',
        '| :--- | :--- | :--- | :--- | :--- |',
    ]
    for item in manifest:
        lines.append(
            f"| [`{item['id']}`]({item['source']}) | {item['name']} | {item['authors']} | CC0 1.0 | {item['usage']} |"
        )
    lines.append('')
    ATTRIBUTION_MD.write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    print(f"[CC0] Wrote attribution table to {ATTRIBUTION_MD}")


if __name__ == '__main__':
    main()
