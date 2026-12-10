# 樹木と冠雪の表現 — 調査レポート（ver 3.4.0b 時点）

対象：「01 架空地図」の航空写真（L6 `renderAerialGen`）と、その入力になる L4 の見た目（`appearance`）・積雪（`classify`）。
目的：ver 3.4 / 3.4.0b で入れた樹冠と冠雪の表現を点検し、実物（航空写真・衛星画像）と文献に照らして何が足りないかを整理する。
そのうえで、次の修正で何をどの順に直すかを提案する。

> **実装状況（V3.4.1）**：T1〜T6・S1〜S5 を V3.4.1 で実装した（式と定数は `SIMULATION_SPEC_V3.md` の 6 章・6.4 節・8.4 節）。
> S6 は、雪の縁の陰影がセル単位で不連続だったことによる階段状の模様と判明し、同じ版で修正した。
> 実装時の変更点：太陽の方位は左上に固定（高度だけ緯度と月で変える）、単木表示への切り替えは樹冠 1.8〜3.2 px（本書の提案は 4 px）。
>
> この文書は調査報告で、正本仕様書ではない。採用した内容は実装と同じコミットで `SIMULATION_SPEC_V3.md` に移す。
> 文献の値の一部は二次資料（総説・引用元の要約）から取った。実装前に原典で確認するものには「要原典確認」と書いた。

---

## 0. 結論（要約）

| # | 問題 | 影響 | 優先度 |
|---|---|---|---|
| T1 | 樹冠要素のサイズを表示倍率から決めている（30 m·2^k ≥ 5.5 px）。全図や中倍率では 1 要素が数百 m〜数 km の「樹群」になるのに、単木と同じドームと落ち影で描いている | 全図・中倍率で「巨大な丸い木」に見える。影の長さが実寸と合わない | **高** |
| T2 | 太陽の向き（左上）と高度（約 40°）が固定 | 冬・高緯度の長い影や夏・低緯度の短い影が出ず、季節感が弱い | **高** |
| T3 | 密林が石畳状（どの樹冠も同じ大きさで、暗い輪郭線で囲まれる） | 森が「セルの集まり」に見え、立体感がかえって人工的になる | **高** |
| T4 | 針葉樹と広葉樹の形の差が半径 ×0.72 と高さの係数だけ | 針葉樹林の「細い円錐と長く細い影」が出ない | 中 |
| T5 | 配置が「ジッター格子＋独立間引き」のみ | 疎林が群生にならず、密林が規則的にならない（実際は密林ほど規則的、サバンナは群生） | 中 |
| T6 | 冬の落葉樹を不透明な茶色の円で描いている | 葉のない林の下の雪や地面が見えない | 中 |
| S1 | 雪の被覆が「積雪量＋ノイズのしきい値」 | 積雪量と被覆率の関係（消耗曲線）に根拠がない。全図と拡大で被覆率がずれる | **高** |
| S2 | 風の効果を「勾配と風向の内積」で近似している | 稜線の風下の吹きだまり・雪庇、谷の吹き込みなど、風上の地形による遮蔽が出ない | **高** |
| S3 | 融雪に日射（斜面方位）が入っていない | 南向き斜面（北半球）の雪が早く消える非対称が出ない | **高** |
| S4 | 森林下の雪の見え方が「樹冠から何割突き出すか」だけ | 樹冠への着雪（降雪直後の白い針葉樹）と、林床の雪が樹冠の隙間からだけ見える効果がない | 中 |
| S5 | 雪の色が一定で、陰影は単純な乗算 | 古い雪の灰色化や日陰の青み（天空光）がなく、日陰の雪が灰色に見える | 中 |
| S6 | 雪原の縁にある平らな灰色の矩形パッチ（スクリーンショットで確認） | 不自然な直線の縁が出る。原因は未調査 | 要調査 |

**推奨する修正順**（各段階でブラウザと Node の回帰確認を行う）
1. S3 日射融雪 → S1 消耗曲線 → S2 風の遮蔽指標 Sx（L4 の積雪計算をまとめて改める）
2. T2 太陽位置 → T1 スケール別の描画（単木／樹群テクスチャ）→ T3 樹冠サイズの分布と輪郭の改善
3. S4 樹冠への着雪と林床の雪 → S5 雪の色と影の色
4. T4 樹形・T5 配置パターン・T6 冬の落葉樹
5. S6 の原因調査（並行して実施）

---

## 1. 現状の実装の点検

### 1.1 樹冠（`scene_map.js` の `renderAerialGen`）

- **配置**：世界座標のジッター格子。セル幅 `Sz = 30 m·2^k` は、`Sz ≥ 5.5·(m/px)` を満たす最小の k。各格子点に `hash < q = min(1, p/0.82)` で樹冠を置き、半径は `(0.5 + 0.22·fill)·(0.75 + 0.5·hash)`（針葉樹は ×0.72）。
- **陰影**：Lambert のドーム、縁の遮蔽 ×(1 − 0.22)、樹冠ごとの明度 ±14 %。
- **影**：樹冠の高さ（広葉樹 1.7r、針葉樹 2.6r）と画素の表面高の差 Δh から、右下へ 0.47·Δh ずらした円で影を落とす。影の色は青み。
- **点検結果**
  - ×32 の密林のクロップでは、樹冠がほぼ同じ大きさの多角形に暗い輪郭線が付き、石畳のように見える（T3）。
  - 全図では要素が数 km の樹群になるが、描画は単木と同じ。そのため影の長さも「数 km の木」の影になる（T1）。木の実際の高さは 10〜40 m なので、全図で見える影は本来ほぼない。
  - 太陽は常に左上・同じ高度。季節・緯度の変化がない（T2）。

### 1.2 冠雪（L4 `classify` と L6）

- **L4**
  - 度日法：融雪係数 3.5 mm/°C/日、気温のみ。
  - 風：風上斜面で降雪を増やし、稜線ではウインドスカーで減らす（ridge は半径 ≈ 1 km の凸度）。風下では風上 1.5 km の比高から吹きだまりを足す。
  - 急斜面の落雪（ver 3.4）。
- **見た目**（ver 3.4.0b）
  - 風速・`sw`（勾配と風向の内積）・降雪量から、まだら度（ch15）と吹きだまり（ch16）を作る。
  - L6 は「積雪量＋テクスチャ＋縞」をしきい値で切って被覆を決める。
- **点検結果**
  - 被覆率と積雪量（SWE）の関係に根拠がない（S1）。
  - 斜面方位による融雪差がない（S3）。
  - 風の効果は局所勾配が主で、風上の地形による遮蔽（稜線の陰）は L4 の吹きだまり項だけ（S2）。
  - 日陰の雪が灰色になる（S5）。
  - 雪原の縁に、直線の縁を持つ平らな灰色の領域がある（S6。ver 3.3.5 の画像にもあり、今回の回帰ではない）。

---

## 2. 文献・実物から分かること

### 2.1 樹冠の見え方 — 幾何光学モデル（Li & Strahler）

- Li & Strahler の幾何光学モデルは、画素を「離散した樹冠（楕円体・円錐）の集まり」として扱う。画素の明るさを 4 つの面積比の混合として求める：日向の樹冠 Kc・日向の地面 Kg・日陰の樹冠 Kt・日陰の地面 Kz。
  - 入力は樹冠の形・大きさ・密度と太陽・視線の角度。樹冠どうしが影を落とし合う効果（mutual shadowing）も含む。
  - 針葉樹林の初期版は樹冠を円錐で扱った。
- **示唆**
  - 単木を解像できない倍率（全図・中倍率）では、樹冠を 1 つずつ描くより、Kc・Kg・Kt・Kz の面積比で画素の色を決めるほうが物理的に正しい。被覆率・樹冠の大きさ・太陽高度から統計的に決められる。
  - 単木を解像できる倍率（目安で樹冠直径 ≥ 4〜5 px）でだけ個体を描けばよい（→ T1 の解決策）。
  - Kt（日陰の樹冠）と Kz（日陰の地面）は太陽高度が低いほど増える。冬や高緯度の森は暗く、コントラストが強い（→ T2）。

### 2.2 樹冠の大きさと形（アロメトリー）

- 樹冠の寸法は樹高・胸高直径とべき乗則でつながり、典型的な指数は ≈ 2/3 とされる（総説より）。樹冠半径・樹高の大規模データベースに Tallo（5,000 種超、約 50 万本）がある。
- 若木では針葉樹の樹冠幅が広葉樹より広い例があるが、樹高が上がると両者は収束する（オレゴンの耐陰性樹種の研究）。
- **描画用の簡略値**（要原典確認。Tallo などで種群ごとに確かめる）
  - 針葉樹（トウヒ・モミ型）：樹冠半径/樹高 ≈ 0.12〜0.2。細い円錐で、影は細長い。
  - 広葉樹（ブナ・ナラ型）：樹冠半径/樹高 ≈ 0.25〜0.4。半球〜楕円体で、影は丸く短め。
  - 熱帯雨林：突出木（emergent）が林冠から抜け出し、樹冠の大きさの分布が広い（対数正規的）。
- **示唆**：樹冠半径を一様乱数（0.75〜1.25 倍）でなく対数正規分布にし、まれに大きな突出木を混ぜると、石畳状（T3）が崩れる。

### 2.3 樹木の空間配置

- 点過程の配置は「ランダム／集中（群生）／規則（離散）」の 3 型。
- 密な林分ほど競争で規則的な配置になりやすい。開けたサバンナでは促進作用や火災で群生しやすい（ただし種や攪乱でパターンは変わり、空間統計だけで競争を判定するのは難しいとの指摘もある）。
- **示唆**
  - 被覆率 p が高いほど配置を規則的に（ジッターを小さく、ポアソン円盤的に）。
  - p が低いほど群生に（親点の周りに子を散らすクラスター過程）。
  - 低倍率の樹群テクスチャにも同じ性質を持たせる（→ T5）。

### 2.4 積雪の空間分布 — 消耗曲線と変動係数

- Liston（2004）は、格子内の積雪（SWE）の分布を対数正規分布とし、その変動係数 CV を気温・地形・風速の区分で割り当てた。例えば一時的な積雪は CV ≈ 0.06。
  - 風の強い高山・ツンドラでは CV が大きい（区分ごとの値は要原典確認）。
- 消耗曲線（積雪被覆率 SCA と平均 SWE の関係）の形は主に CV で決まる（Luce & Tarboton 2004）。対数正規分布に一様な融雪を当てると消耗曲線が導ける（Essery & Pomeroy 2004）。
- **示唆**
  - 被覆率を「しきい値＋ノイズ」でなく、`SCA = P(SWE_局所 > 0)` として計算する。局所 SWE は平均 SWE と CV で決まる対数正規分布に従う。
  - 画素ごとのノイズを分布の分位点に使えば、全図（被覆率で平均した色）と拡大（個々の雪の斑）で被覆率がそろう（→ S1）。
  - CV は風速と起伏（L4 の ridge・Sx）から決める。風が強く起伏が大きいほど CV が大きく、まだら（→ S2 とつながる）。

### 2.5 風による再配分 — Winstral の Sx

- Sx（最大風上勾配）は、各地点から風上方向へ最大距離 d_max まで見た地平線の角度。主風向を中心とする数方位で平均する。
  - Sx > 0 は風上に高まりがある「遮蔽された」地点で、吹きだまり・雪庇ができる。Sx < 0 は「露出した」稜線・凸部で、雪が飛ばされる。
- 流域規模の吹きだまり予測に費用対効果の高い近似として使われ、雪崩の発生区の判定にも使われる。d_max ≈ 100〜300 m で相関が良いという報告がある（地点依存）。
- より物理的なモデルに SnowTran-3D（Liston & Sturm 1998）がある。ブラウザの予算では重いので、Sx で近似するのが妥当。
- **示唆**：L4 の「風上 1.5 km の比高」を Sx に置き換え、細密グリッドでは d_max ≈ 300 m 相当で計算する（→ S2）。

### 2.6 日射と斜面方位

- 中緯度では赤道向き斜面（北半球の南向き）が短波放射を多く受け、融雪が早い。焼け跡のコロラドの観測では、南向き斜面の最大 SWE が北向きより 22 日早く来た。
- 南北斜面の差は傾斜とともに大きくなる（10° で 3 mm、50° で 18 mm のモデル例）。
- **示唆**：融雪係数に日射項を加える（Hock 1999 の拡張度日法：`M = (MF + a·I_pot)·T⁺`。I_pot は斜面の潜在日射）。L2 の太陽赤緯（Cooper 1969）が流用できる。これで南向き斜面の雪線が上がる非対称が出る（→ S3）。

### 2.7 森林と雪

- 樹冠は地上の雪を隠し、上から見える地面の割合（可視ギャップ率 VGF）は樹冠構造と視角で決まる。衛星の雪被覆は森林で過小評価され、補正には幾何光学モデル（GORT）による VGF が使われる。
- 樹冠は降雪を捕捉し（Hedstrom & Pomeroy 1998）、その後は時間・気温・風で落とす（指数減衰型の落雪モデル）。気温と風に依存する落雪モデルのほうが観測とよく合うという比較研究がある。
- **示唆**（→ S4）
  - 降雪のあった月・寒冷で風の弱い条件では、針葉樹の樹冠に着雪させる（白っぽい樹冠）。暖かい・風が強い月は落雪して樹冠が暗く戻る。
  - 林床の雪は樹冠の隙間（VGF）からだけ見える。

### 2.8 雪の色

- 新雪のアルベドは ≈ 0.85〜0.9、古い雪は ≈ 0.5（経過日数と正の気温で低下。米陸軍工兵隊 1956 の経験式）。
- 日陰の雪は直達光がなく天空光（青）で照らされるため青みを帯びる（一般的な放射の性質）。
- **示唆**：雪の明度を「最後の降雪からの経過」と「月の正の気温」で下げる。日陰の雪は乗算でなく、天空光の色 `≈ (0.55, 0.65, 0.85)·強度` に寄せる（→ S5）。

---

## 3. 修正案（次の版の設計案）

### 3.1 太陽位置（T2）— L6、計算は軽い

- 太陽高度と方位を、図の中心緯度 φ_c と月 m の太陽赤緯 δ_m（L2 と同じ Cooper 式）から求める。描画は南中（現地正午）の太陽とする。
  - 高度 `h = 90° − |φ − δ|`、方位は北半球で南、南半球で北。
- 地図の方向感（光源が左上だと凹凸が凸に見える）のため、方位は ±35° の範囲で左上寄りに丸める案と、真の方位を使う案の 2 択。**推奨は前者**（凹凸反転の錯視を避けるため）。
- ヒルシェード・樹冠の陰影・影の長さ（`影長 = 高さ / tan h`）をこの太陽から決める。冬・高緯度は影が長く、夏・低緯度は短くなる。

### 3.2 スケール別の樹冠描画（T1・T3）

| 表示 | 単木の樹冠径の画素数 | 方式 |
|---|---|---|
| 拡大（単木が見える） | ≥ 4 px | **個体描画**：対数正規の樹冠半径（σ ≈ 0.35）、まれな突出木、型別の形（針葉樹＝円錐、広葉樹＝楕円体）、太陽からの影（樹高 × 1/tan h） |
| 中間 | 1〜4 px | **樹群テクスチャ**：個体描画を縮小した平均（または低解像度でベイクして縮小）。輪郭線は描かない |
| 全図 | < 1 px | **Li–Strahler 混合**：Kc・Kg・Kt・Kz の面積比を被覆率 p、樹冠形、太陽高度から求め、4 色の加重平均で画素色を決める（樹群の起伏は林分ノイズの明暗だけで表す） |

- 実寸の樹冠径は型ごとに固定する（例：針葉樹 4〜8 m、広葉樹 8〜16 m、熱帯の突出木 20〜30 m）。表示倍率で要素サイズを変えない。
- 個体描画のときに石畳状を避ける工夫：
  - 暗い輪郭線（縁の遮蔽）を弱める。
  - 隙間の暗さは「影」と「林床の暗さ」で表す。
  - 半径の分散を大きくし、樹冠どうしを重ねてよいことにする。
  - 色の差は日向（黄緑寄り）と日陰（青緑寄り）で付ける。

### 3.3 配置（T5）

- p ≥ 0.6：ポアソン円盤的（格子のジッターを 0.25 以下、間引きなし）。
- 0.1 < p < 0.6：クラスター過程。親点は粗い格子（3〜5 倍）、子は親の周りに正規分布で配置。
- p ≤ 0.1：まれな孤立木と、水辺の林（土壌水分・河川距離で重み）。

### 3.4 樹形（T4）・冬の落葉樹（T6）

- 針葉樹：円錐。頂部が明るく、日陰側半分が暗く、影は細長い三角形。
- 落葉樹の冬：樹冠を不透明で塗らず、枝の格子（30〜50 % の被覆）として地面や雪を透かす。影も薄く（≈ 30 %）する。

### 3.5 積雪の分布（S1・S2・S3）— L4

1. **拡張度日法**：`M = (MF + a·I_pot)·max(0, T)`。I_pot は月の南中太陽と斜面の法線から求める潜在日射（細密でも同じ式）。目安は MF ≈ 2.0 mm/°C/日、a は南北斜面の差が観測規模（数週間）になるよう調整する。
2. **Sx（風上の遮蔽）**：主風向（月の風）±30° の 3 方位で、細密グリッドなら d_max ≈ 300 m、基本グリッドなら 1〜2 セルの地平線角を計算する。
   - 降雪に `×(1 + k_s·clamp(Sx, −0.2, 0.3))` を掛け、Sx < 0（露出）では風速に応じたスカーを強める。
   - 稜線の風下で Sx が急変する所に雪庇（細い明るい帯）を出す。
3. **消耗曲線**：画素の局所 SWE を `SWE·exp(σ·z − σ²/2)` とする（z は画素ごとの標準正規ノイズ、σ² = ln(1 + CV²)）。被覆 = `smoothstep(0, ε, 局所 SWE − 薄雪しきい値)`。
   - CV は 0.1（平坦・弱風・森林内）〜 0.8（強風・起伏大）の範囲で、風速と Sx の分散から決める（Liston 2004 の区分を参考、要原典確認）。
   - 全図では被覆率 SCA（CDF）で平均色にするので、拡大と全図で被覆率が一致する。

### 3.6 森林と雪（S4）、雪の色（S5）— L4/L6

- **着雪**：その月に降雪があり、T < −2 °C で風速 < 6 m/s の月は、針葉樹の樹冠を雪色へ 40〜70 % 寄せる。暖かい・強風の月は 0〜20 % に戻す（落雪）。
- **林床の雪**：樹冠の隙間と、落葉樹の枝の格子越しに見せる（3.4 節）。
- **雪の明度**：新雪 1.0 → 古い雪 0.88（「月の正の度日」と「最後のまとまった降雪からの経過」で）。
- **日陰の雪**：天空光色 `(0.62, 0.70, 0.86)` に寄せる。光の当たる側は暖色寄り `(1.0, 0.98, 0.94)`。

### 3.7 S6（灰色の矩形パッチ）の調査手順

1. 該当位置のベース面「土壌組成」「バイオーム」と、L4 の `perm`・`snow_m`・`soilR` を表示して、どの場が矩形かを特定する。
2. 細密タイルの境界（12 % 余白）と一致するかを確認する。
3. 原因の場を双三次補間か距離場で連続化する。

---

## 4. 計算コストの見積もり

| 項目 | 層 | 追加コストの目安 | 予算への影響 |
|---|---|---|---|
| 太陽位置 | L6 | 地図ごとに定数 | なし |
| Li–Strahler 混合（全図） | L6 | 画素あたり数回の積和 | 現在の個体描画より軽い |
| 個体描画（拡大時） | L6 | 4×4 格子の探索は現状と同じ。対数正規は hash 1 回追加 | ≈ 同等 |
| 拡張度日法 | L4 | セル × 12 か月の日射計算 | +20〜40 ms（生成） |
| Sx | L4 | セル × 3 方位 × 数ステップ | +30〜60 ms（生成。基本グリッドは近傍のみ） |
| 消耗曲線 | L6 | 画素あたり exp 1 回 | 小 |

生成時間は現在 Node 36 地図で最大 3.76 s。L4 の追加は計 +50〜100 ms の見込みで、上限 5.0 s には収まる。目標 3.8 s を超える可能性があるので、Sx は基本グリッドを近傍探索にとどめ、細密グリッド（拡大時）でだけ正確に計算する。

---

## 5. 検証方法（修正時）

- **定量（Node）**
  - 南北斜面の雪消え月の差（北半球の 40°N 山地で、南向き斜面の雪が 2〜6 週早く消える）。
  - SCA と平均 SWE の関係が消耗曲線の形になること。
  - 全図と拡大で、同じ範囲の被覆率の差が 5 % 以内であること。
- **目視（ブラウザ、PC・タブレット・スマホ）**
  - 夏至・冬至付近、40°N と 60°N と 10°S で影の長さと向き。
  - 密林・疎林・サバンナの配置。
  - 風の強い稜線（まだらとサスツルギ）と風下（雪庇・吹きだまり）。
  - 降雪直後の針葉樹の着雪。
- **回帰**：生成時間（上限 5.0 s・目標 3.8 s）、NaN 0、細密タイルの描画時間、コンソールエラー 0。

---

## 6. 参考資料

### 本調査で確認した資料（検索結果・二次資料を含む）

- Li–Strahler 幾何光学モデル（4 成分 Kc/Kg/Kt/Kz・相互遮蔽・円錐樹冠）
  - [DTIC ADA263570](https://apps.dtic.mil/sti/pdfs/ADA263570.pdf)
  - [DTIC ADA256680](https://apps.dtic.mil/sti/pdfs/ADA256680.pdf)
  - [WUR edepot 310358](https://edepot.wur.nl/310358)
  - [Remote Sensing 14(8) 1821（SGOT）](https://api.crossref.org/works/10.3390%2FRS14081821)
  - [DOAJ（Remote Sensing 2022）](https://doaj.org/article/971e7d5f67a6419a9ed683e28c18e6ab)
  - [NASA NTRS 19860004330（針葉樹林の幾何光学モデル）](https://ntrs.nasa.gov/api/citations/19860004330/downloads/19860004330.pdf)
  - [GMD 7, 1357 (2014)](https://gmd.copernicus.org/articles/7/1357/2014/gmd-7-1357-2014.pdf)
  - [GMD preprint gmd-2013-157 v5](https://gmd.copernicus.org/preprints/6/6927/2013/gmd-2013-157-manuscript-version5.pdf)
  - [GMD preprint gmd-2013-157 v4](https://gmd.copernicus.org/preprints/6/6927/2013/gmd-2013-157-manuscript-version4.pdf)
  - [Springer 978-3-642-75389-3_13](https://link.springer.com/doi/10.1007/978-3-642-75389-3_13)
- 積雪の格子内分布・消耗曲線（Liston 2004、Luce & Tarboton 2004、Essery & Pomeroy 2004）
  - [USDA Treesearch 8353](https://research.fs.usda.gov/treesearch/8353)
  - [Cambridge core reader](https://resolve.cambridge.org/core/product/31431D2089760AF65C4DF66BF69D75C4/core-reader)
  - [Annals of Glaciology PDF](https://resolve.cambridge.org/core/services/aop-cambridge-core/content/view/31431D2089760AF65C4DF66BF69D75C4/S0260305500256103a.pdf/implications-of-spatial-distributions-of-snow-mass-and-melt-rate-for-snow-cover-depletion-theoretical-considerations.pdf)
  - [USU digitalcommons cee_facpub/3647](https://digitalcommons.usu.edu/cee_facpub/3647)
  - [USU digitalcommons cee_facpub/2884](https://digitalcommons.usu.edu/cee_facpub/2884/)
  - [Cuadernos de Investigación Geográfica 4951](https://publicaciones.unirioja.es/ojs/index.php/cig/article/download/4951/3983/14188)
  - [USFS RMRS 2001](https://fs.usda.gov/rm/boise/publications/watershed/rmrs_2001_lucec004.pdf)
  - [TC preprint tc-2016-188](https://tc.copernicus.org/preprints/tc-2016-188/tc-2016-188.pdf)
  - [UCAR EOL ARCSS138](https://data.eol.ucar.edu/file/download/41A62E91F24/ARCSS138.html)
  - [NOAA 44778](https://repository.library.noaa.gov/view/noaa/44778/noaa_44778_DS1.pdf)
- 風による再配分（Winstral の Sx、SnowTran-3D）
  - [NOAA 54254](https://repository.library.noaa.gov/view/noaa/54254/noaa_54254_DS1.pdf)
  - [NSF PAR 10314282](https://par.nsf.gov/servlets/purl/10314282)
  - [Journal of Glaciology 補足資料](https://static.cambridge.org/content/id/urn:cambridge.org:id:article:S0022143020000921/resource/name/S0022143020000921sup001.pdf)
  - [SnowTran-3D（Journal of Glaciology）](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/9D28335437B0D4732991D0137A96EDFD/S0022143000201330a.pdf/simulating-complex-snow-distributions-in-windy-environments-using-snowtran-3d.pdf)
  - [SnowTran-3D 別版 PDF](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/9D28335437B0D4732991D0137A96EDFD/S0022143000201330a.pdf/simulating_complex_snow_distributions_in_windy_environments_using_snowtran3d.pdf)
  - [SnowTran-3D 書誌ページ](https://www.cambridge.org/core/product/9D28335437B0D4732991D0137A96EDFD)
  - [SnowTran-3D 書誌ページ（resolve）](https://resolve.cambridge.org/core/journals/journal-of-glaciology/article/simulating-complex-snow-distributions-in-windy-environments-using-snowtran3d/9D28335437B0D4732991D0137A96EDFD)
  - [UW ResearchWorks](https://digital.lib.washington.edu/researchworks/bitstreams/f955e6f5-5bad-4b9a-92b8-a890090ff664/download)
  - [EGUsphere 2026-485 v3](https://egusphere.copernicus.org/preprints/2026/egusphere-2026-485/egusphere-2026-485-manuscript-version3.pdf)
  - [EGUsphere 2026-485 v2](https://egusphere.copernicus.org/preprints/2026/egusphere-2026-485/egusphere-2026-485-manuscript-version2.pdf)
- 樹冠の着雪と落雪（Hedstrom & Pomeroy 1998 ほか）
  - [UW ResearchWorks](https://digital.lib.washington.edu/researchworks/bitstreams/8ec45ed7-1583-4a37-9f30-081ddaa46cdc/download)
  - [NOAA 45150 PDF](https://repository.library.noaa.gov/view/noaa/45150/noaa_45150_DS1.pdf)
  - [NOAA 45150](https://repository.library.noaa.gov/view/noaa/45150)
  - [Lundquist et al. 2021](https://www.co.chelan.wa.us/files/natural-resources/documents/Lundquist%20et%20al%202021%20-%20Snow%20interception%20modelling%20-%20Isolated%20observations%20have%20led%20to%20LSM%20lacking%20appropriate%20temperature%20sensitivities.pdf)
  - [Aspen Bibliography 1200](https://digitalcommons.usu.edu/aspen_bib/1200)
  - [NASA Snow：落雪パラメタリゼーションの比較（2022）](https://snow.nasa.gov/pubs/2022/evaluating-multiple-canopy-snow-unloading-parameterizations-summa-time-lapse-photography)
  - [HESS preprint hess-2019-348 v5](https://hess.copernicus.org/preprints/hess-2019-348/hess-2019-348-manuscript-version5.pdf)
  - [HESS preprint hess-2019-348 v4](https://hess.copernicus.org/preprints/hess-2019-348/hess-2019-348-manuscript-version4.pdf)
  - [HESS preprint hess-2019-348 v3](https://hess.copernicus.org/preprints/hess-2019-348/hess-2019-348-manuscript-version3.pdf)
  - [arXiv 2511.18564](https://arxiv.org/pdf/2511.18564)
- 樹冠のアロメトリー
  - [PMC3375085](https://pmc.ncbi.nlm.nih.gov/articles/PMC3375085)
  - [HJ Andrews pub1804](https://andrewsforest.oregonstate.edu/sites/default/files/lter/pubs/pdf/pub1804.pdf)
  - [PMC4840475](https://pmc.ncbi.nlm.nih.gov/articles/PMC4840475)
  - [Frontiers ffgc.2022.1084480](https://www.frontiersin.org/journals/forests-and-global-change/articles/10.3389/ffgc.2022.1084480/pdf)
  - [Frontiers ffgc.2022.1084480（別 URL）](https://www.frontiersin.org/articles/10.3389/ffgc.2022.1084480/pdf)
  - [Nature Index（森林生態系のアロメトリー）](https://www.nature.com/nature-index/topics/l4/allometric-dynamics-in-forest-ecosystems)
  - [ANU mensuration：Tree crown](https://fennerschool-associated.anu.edu.au/mensuration/crown.htm)
  - [ANU mensuration：Quantifying the tree crown](https://fennerschool-associated.anu.edu.au/mensuration/BrackandWood1998/CROWN.HTM)
  - [Forest Systems 20976](https://fs.revistas.csic.es/index.php/fs/article/download/20976/6482/)
  - [TUM Waldwachstum 555](https://www.waldwachstum.wzw.tum.de/fileadmin/publications/555.pdf)
- 雪のアルベドの経時低下
  - [Journal of Glaciology（2017）](https://cambridge.org/core/services/aop-cambridge-core/content/view/S0022143017000545)
  - [Cambridge core reader 32570DDD](https://www.cambridge.org/core/product/32570DDDEF35ED612F8BA87D67C9855E/core-reader)
  - [ECMWF IFS 文書 59EsF](https://confluence.ecmwf.int/x/59EsF)
  - [NOAA 59139](https://repository.library.noaa.gov/view/noaa/59139/noaa_59139_DS1.pdf)
  - [arXiv 2606.05419](https://arxiv.org/pdf/2606.05419)
  - [ADS 1980JAtS...37.2712W](https://ui.adsabs.harvard.edu/abs/1980JAtS...37.2712W/abstract)
  - [Sandia SAND2024-05797C](https://www.sandia.gov/app/uploads/sites/243/dlm_uploads/2024/05/RileyPVPMC2024_SAND2024-05797C-.pdf)
  - [McMaster thesis（Green 1980）](https://macsphere.mcmaster.ca/bitstream/11375/17852/1/Green_Leslie_J_1980Apr_B.A..pdf)
  - [ECMWF IFS 文書 fZAlK](https://confluence.ecmwf.int/x/fZAlK)
  - [Cambridge core reader C30D6E40](https://www.cambridge.org/core/product/C30D6E409BD60478FA65FD7131F55A33/core-reader)
- 森林下の雪の可視性（VGF・GORT・MODIS 補正）
  - [NASA NTRS 20140010171](https://ntrs.nasa.gov/api/citations/20140010171/downloads/20140010171.pdf)
  - [HKU 10722/323165 PDF](https://hub.hku.hk/bitstream/10722/323165/1/content.pdf)
  - [HKU 10722/323165](https://repository.hku.hk/handle/10722/323165)
  - [NSF PAR 10131285](https://par.nsf.gov/servlets/purl/10131285)
  - [MODIS abstract 53212](https://modis.gsfc.nasa.gov/sci_team/pubs/abstract_new.php?id=53212)
  - [MODIS abstract 01484](https://modarch.gsfc.nasa.gov/sci_team/pubs/abstract_new.php?id=01484)
  - [ForestGEO 146949](https://forestgeo.si.edu/node/146949)
  - [NOAA 41855](https://repository.library.noaa.gov/view/noaa/41855/noaa_41855_DS1.pdf)
  - [季節積雪のリモートセンシングの進歩（Journal of Glaciology）](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/FFAC5B88D4480213436D6617A5ED208F/S002214300021335Xa.pdf/recent_advances_in_remote_sensing_of_seasonal_snow.pdf)
  - [TC preprint tc-2022-159](https://tc.copernicus.org/preprints/tc-2022-159/tc-2022-159.pdf)
- 樹木の空間配置（密林の規則性・サバンナの群生）
  - [Hesselbarth et al. 2018](https://publications.goettingen-research-online.de/bitstream/2/72359/1/Hesselbarth_et_al_2018_Journal_of_Arid_Environments_157_September_2017.pdf)
  - [Dohn et al. 2017](https://www.ars.usda.gov/ARSUserFiles/40259/56.%20Dohn_et_al-2017-Ecology.pdf)
  - [UKZN ResearchSpace](https://researchspace.ukzn.ac.za/server/api/core/bitstreams/00bc590c-2e28-4f49-b808-59dd913afaaa/content)
  - [Wits WIReDSpace](https://wiredspace.wits.ac.za/bitstreams/bb004f6a-3a19-4248-a605-60d6d8a16a4c/download)
  - [WUR edepot 42824](https://edepot.wur.nl/42824)
  - [American Naturalist 10.1086/650368](https://www.journals.uchicago.edu/doi/10.1086/650368)
  - [American Naturalist reader](https://www.journals.uchicago.edu/doi/reader/10.1086/650368)
  - [Plant Ecology s11258-012-0115-4](https://link.springer.com/doi/10.1007/s11258-012-0115-4)
  - [arXiv 1304.6623](https://arxiv.org/pdf/1304.6623)
  - [arXiv 1412.4701](https://pdf.arxiv.org/pdf/1412.4701)
- 斜面方位と融雪
  - [CORE 36185443](https://core.ac.uk/download/36185443.pdf)
  - [USDA Treesearch 69718](https://research.fs.usda.gov/download/treesearch/69718.pdf)
  - [UBC ATSC113 aspect effects](https://www.eoas.ubc.ca/courses/atsc113/snow/met_concepts/07-met_concepts/07h-aspect-effects/)
  - [Annals of Glaciology（Canadian LSS の地形表現）](https://www.cambridge.org/core/journals/annals-of-glaciology/article/strategy-to-represent-impacts-of-subgridscale-topography-on-snow-evolution-in-the-canadian-land-surface-scheme/C49EBE2D724945456E060B145B8CF1EA)
  - [同 書誌ページ](https://www.cambridge.org/core/product/C49EBE2D724945456E060B145B8CF1EA)
  - [EGUsphere 2024-2364 v3](https://egusphere.copernicus.org/preprints/2024/egusphere-2024-2364/egusphere-2024-2364-manuscript-version3.pdf)
  - [TC 19, 2507 (2025)](https://tc.copernicus.org/articles/19/2507/2025/)
  - [Colorado State Univ. ニュース（2024-09-23）](https://newsmediarelations.colostate.edu/2024/09/23/location-location-location-snowpack-storage-and-runoff-timing-in-burn-scars-depend-on-site-and-terrain/)
  - [USU hydrology ch7](https://hydrology.usu.edu/dtarb/ch7dgt.pdf)
  - [EurekAlert 1058611](https://www.eurekalert.org/news-releases/1058611)
- 森林の描画技法（インポスター・LOD）
  - [arXiv 2208.01471](https://ar5iv.labs.arxiv.org/html/2208.01471)
  - [arXiv 2208.01471 書誌](https://export.arxiv.org/abs/2208.01471)
  - [ZČU N23](https://otik.uk.zcu.cz/bitstream/11025/1695/1/N23.pdf)
  - [TU Wien 2006 G_P_06_RFS](https://www.cg.tuwien.ac.at/research/publications/2006/G_P_06_RFS/G_P_06_RFS-Report.pdf)
  - [Unity Discussions：遠景の森](https://discussions.unity.com/t/any-demo-scene-of-dense-forest-visible-far-into-the-distance-e-g-on-distant-mountain-side/935313)
  - [Saarland MLI RT2006](https://publikationen.sulb.uni-saarland.de/bitstream/20.500.11880/25910/1/MLI_RT2006.pdf)
  - [Saarland MLI RT2006（universaar）](https://universaar.uni-saarland.de/bitstream/20.500.11880/25910/1/MLI_RT2006.pdf)
  - [Candussi 2005 EG](https://sites.cs.ucsb.edu/~holl/pubs/Candussi-2005-EG.pdf)
  - [Godotfest 2025：大規模植生の描画](https://media.ccc.de/v/godotfest2025-plants-polygons-and-pixels-large-scale-vegetation-rendering-in-godot)
  - [three.js forum：procedural instanced forest](https://discourse.threejs.org/t/procedural-instanced-forest-high-performance-real-trees/88610.md)

### 本調査では原典を開いていない一次文献（実装前に確認する）

- Li, X., Strahler, A. H. (1985). Geometric-optical modeling of a conifer forest canopy. *IEEE TGRS*, GE-23(5), 705–721.
- Liston, G. E. (2004). Representing subgrid snow cover heterogeneities in regional and global models. *J. Climate*, 17(6), 1381–1397.
- Luce, C. H., Tarboton, D. G. (2004). The application of depletion curves for parameterization of subgrid variability of snow. *Hydrol. Process.*, 18, 1409–1422.
- Essery, R., Pomeroy, J. (2004). Implications of spatial distributions of snow mass and melt rate for snow-cover depletion: theoretical considerations. *Ann. Glaciol.*, 38, 261–265.
- Winstral, A., Elder, K., Davis, R. E. (2002). Spatial snow modeling of wind-redistributed snow using terrain-based parameters. *J. Hydrometeorol.*, 3, 524–538.
- Liston, G. E., Sturm, M. (1998). A snow-transport model for complex terrain. *J. Glaciol.*, 44(148), 498–516.
- Hedstrom, N. R., Pomeroy, J. W. (1998). Measurements and modelling of snow interception in the boreal forest. *Hydrol. Process.*, 12, 1611–1625.
- Hock, R. (1999). A distributed temperature-index ice- and snowmelt model including potential direct solar radiation. *J. Glaciol.*, 45(149), 101–111.
- U.S. Army Corps of Engineers (1956). *Snow Hydrology*. North Pacific Division, Portland.
- Cooper, P. I. (1969). The absorption of radiation in solar stills. *Solar Energy*, 12, 333–346（L2 で使用中の太陽赤緯式）.
