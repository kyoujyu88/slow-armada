# 試遊版のアート制作記録

2026-12-17 の試遊版用に、内蔵画像生成ツールでゲーム専用の画像を4点作成した。背景と艦隊の肖像は不透明、惑星は透過の3×3アトラス。ビルド前にWebPへ変換し、実行時に生成サービスへ接続する必要はない。シンボルは [mark.svg](../packages/client/public/mark.svg)、星図上の艦艇は [ships.ts](../packages/client/src/ships.ts) で形状を定義している。

## 星図の背景

[nebula.webp](../packages/client/public/art/nebula.webp)

> Create a single polished cinematic background texture for an original PC space strategy game. Very wide landscape 16:9. Deep outer space only, a sumptuous astronomical long exposure with extremely fine delicate pinprick stars sparsely scattered on a deep ink navy-black void. A huge dim subtly luminous nebula of petrol blue, cobalt and dark turquoise gaseous filaments sweeping up from the far bottom left towards the upper right edge across the field, with graphite dust rifts and faint violet outer wisps. Majestic and atmospheric, realistic finely detailed mottled interstellar gas like a deep space telescope mosaic. Asymmetric drifting cloud structure, overall dark and restrained, isolated sparse tiny bright stars. Keep central gameplay area mostly dark but beautifully textured, strongest light and detail off to the edges, no focal object. No big stars, no sun, no planets or moons, no rings, no galaxies, no ship, no earth, no bright white areas, no lens flares, no UI elements, no text or watermark. Rich black levels and high quality art direction.

## 第1艦隊の旗艦

[flagship.webp](../packages/client/public/art/flagship.webp)

> Original science-fiction fleet strategy game, premium key illustration to use in a player's fleet command panel. Ultra-wide panoramic 2.6:1. Dynamic three quarter broadside from slightly above, one beautifully detailed, long elegant slim white and deep gunmetal armored space cruiser flagship with a single cobalt blue hull stripe and small orange markings, swept armored engine nacelles and tiny warm pinlights. Nose points to the right and slightly down toward the viewer, rear at left, brilliant cyan engine exhaust trailing off into space. An iconic elongated spear silhouette, intricate modular plating, panel grooves and a layered bridge, restrained industrial design. Two much smaller escorts fly in formation in the distance. Entire flagship fits horizontally across the middle 78% of frame, middle third vertically. Thin cool blue planet horizon curving low at the bottom; behind the ship a dark ink-blue space starfield with the faintest icy turquoise nebula. A glint of sunlight picks out the silver-white panels. Cinematic AAA Japanese sci-fi strategy game concept art, crisp hand-painted hard surface detail, bold readable silhouette, sharp lighting, dramatic contrast. No text, no logo, no panels, no UI, no symbols, no borders. Wide landscape image.

## 第2艦隊の旗艦

[escort.webp](../packages/client/public/art/escort.webp)

> A single ultra-wide panoramic illustration, 2.6:1 very wide. Original Japanese science fiction naval space strategy game fleet portrait. One agile escort cruiser in almost full side view, seen from slightly above in three-quarter perspective, sweeping from left to right into a luminous turquoise nebula. The ship's pointed bow faces RIGHT and up slightly. Twin distinct parallel prongs of a long forked white armored prow with black central spine, white porcelain and deep midnight navy hull, white fins, narrow turquoise signals and thin orange identification markings. Broad muscular rear at left with three oversized glowing mint cyan drives, long horizontal blue-green thruster trails streaming away to the left. Layered industrial paneling and small gold pinlights, elegant heroic silhouette like a hunting falcon, high-end hard surface design. Two very small distant escort spacecraft, dim blue planetary crescent at far back right, space dust. Cinematic AAA key art, crisp sunlit silver edges. Entire flagship must fit inside the middle 80% of frame horizontally and middle half vertically, high contrast dark navy background with deep teal on upper left, empty space below ship, dark bottom margin. No typography, no words, no watermark, no text, no interface elements.

## 惑星9種

[worlds.webp](../packages/client/public/art/worlds.webp)

> Create a single SQUARE texture atlas 3 by 3 for an original space strategy game. EXACT regular 3x3 square grid of NINE small distinct circular planets, one perfect centered sphere per square cell. Each circular planet occupies exactly 75% of the width of its own cell, fully contained in its cell. All planets are the same size. Transparent background, real alpha between planets. No borders, no text, no dividers, no frames. Premium realistic cinematic space art, exceptionally beautiful when small: crisp atmosphere, mottled land, swirling weather, different surface features. Every planet has the SAME direction of light from upper left, lit about two thirds, with dark lower right shadow and a jewel-like thin atmospheric edge glow. Top row: a blue and turquoise ocean world with white cloud swirls, a sandy ochre planet, a lavender and purple banded gas giant. Middle row: teal green jungle with cream clouds, pale arctic ice blue world, burnt orange red volcanic world with lava. Bottom row: ocean sapphire blue gas giant, dramatic golden and cream striped planet, craggy crimson and rust rocky desert world. Perfect smooth circular silhouettes. No rings, no moons, no stars, no galaxy, no spaceships, no cast shadows. Orthographic view, all nine centered in their individual cells.

## 星系と戦闘の拡大表示

恒星の光球と周縁光は [stellar.ts](../packages/client/src/stellar.ts) で恒星の種類ごとに描き、一度作った画像を再利用する。惑星は上記の9種から選び、公転位置はゲーム内時刻から求める。交戦中も恒星と軌道の位置は保ち、光量を下げて艦影と射線を優先する。

個艦は [ships.ts](../packages/client/src/ships.ts) で船体、翼、装甲、推進器を組み、WebGLでは同じ形状を複数の艦で共有する。WebGLが使えない環境では同じ形状から作った艦影をCanvasで描く。[formation.ts](../packages/client/src/formation.ts) が各艦の座標と照準を描画位置に変換し、[weapons.ts](../packages/client/src/weapons.ts) が射撃、被弾、シールド、撃沈を描く。戦術画面のための別の試合は用意せず、同じ戦闘を任意の倍率から観察できる。
