# 架空地図シミュレーター 正本仕様書（ver 2.0）

> **[SINGLE SOURCE OF TRUTH]**
> 本ファイルが「01 架空地図」（`games/graphics_lab/map_sim.js`・`scene_map.js`・`map.css`）の唯一の正本仕様書です。
> 旧仕様書 `games/graphics_lab/SIMULATION_RULES_v1.md`（v1 / 第10版）は歴史的アーカイブであり、
> 今回および今後のあらゆる更新・機能拡張（Layer 5 実装・大陸スケール拡張等を含む）において**一切参照・引用してはなりません**。

---

# 1. データ移行指針（V1 → V2.0）

実装着手前に、以下の移行ルールおよび資産の線引きを厳守すること。

## 1.1 旧仕様書（V1）のアーカイブ化と参照禁止ルール【最重要】
- 既存の `games/graphics_lab/SIMULATION_RULES.md`（第10版）は削除せず、**`games/graphics_lab/SIMULATION_RULES_v1.md`** へリネームしてアーカイブ保存すること。
- `SIMULATION_RULES_v1.md` のファイル最上部に、以下のアーカイブ警告バナーを追記すること：
  ```markdown
  > **[ARCHIVED / DO NOT REFERENCE]**
  > 本ファイルは旧バージョン（v1 / 第10版）の歴史的アーカイブです。
  > v2.0 以降の改修・機能追加・バグ修正において、本ファイルを参照・引用してはなりません。
  > 現行の正本仕様書は `games/graphics_lab/SIMULATION_SPEC_V2.md` です。
  ```
- **今後の更新における V1 参照の完全禁止**：
  - 今回および今後のあらゆる更新・機能拡張（Layer 5 実装・大陸スケール拡張等を含む）において、**`SIMULATION_RULES_v1.md` を一切参照しないこと**。
  - 今後の唯一の正本（Single Source of Truth）は **`games/graphics_lab/SIMULATION_SPEC_V2.md`** とする。
  - 既存の `CLAUDE.md` やコード内コメント等に旧 `SIMULATION_RULES.md` への参照記述がある場合は、すべて `SIMULATION_SPEC_V2.md` へ更新すること。

## 1.2 コード移行アプローチ（方針A：コア全面再構築 ＋ 良質資産の抽出再利用）
- 物理シミュレーション本体（`map_sim.js`）および UI レイヤーは、第10版までの継ぎ接ぎ・暗黙依存を一掃するため、V2.0 アーキテクチャ（Layer 0〜6）に基づき**ゼロからクリーンに再構築**すること。
- 既存コードからは以下の「実績ある良質資産」のみを抽出・移植し、旧実装の不具合要因は完全破棄すること。

| 区分 | 対象資産 | 取り扱い |
| :--- | :--- | :--- |
| **完全保全（変更禁止）** | `02 2D風景` シーン、上部共通ナビゲーション、GitHub Pages ルート導線（`index.html` 等） | 一切変更しない。改修対象を「01 架空地図」のモジュール群とスタイルに限定する。 |
| **シード互換性** | 旧 V1 の `seed` 値による地形再現 | **非互換（V2.0 新体系）**と割り切る。旧シード再現のための互換コードは書かない。 |
| **抽出・再利用（移植対象）** | 古地図の手描き表現（羅針盤・装飾枠・ケバ・Douglas–Peucker / Chaikin 簡略化）、3Dヘックスの WebGL 描画基盤・カメラ操作、地名データの編集モデル（追加・名称変更・ドラッグ移動・削除・3Dタグ連動）、PRNG・基礎ノイズ関数 | V2.0 のデータ契約（`z_topo`, `z_water`, `riverGraph` 等）に合わせてクリーンに移植する。 |
| **完全破棄（置換対象）** | 描画層での河川 $z \le 0$ 強制切断パッチ、沿岸距離減衰ベースの旧海流近似、重複したバイオーム塗り分け／旧地表3層合成、旧サイドパネル HTML/CSS（`?` アイコン群・フラットなデータ重畳ボタン・縦長スクロール構造） | すべて破棄し、V2.0 仕様へ置き換える。デッドコードを残さない。 |

## 1.3 推奨実装ステップ
1. **Step 0（ドキュメント移行）**：`SIMULATION_RULES.md` → `SIMULATION_RULES_v1.md` へのリネーム＆アーカイブ警告追記、`games/graphics_lab/SIMULATION_SPEC_V2.md` の作成（本プロンプトの「1. データ移行指針」と「2. V2仕様書」を統合記載）。
2. **Step 1（物理コア再構築）**：`map_sim.js` を Layer 0〜4 の一方向データフロー（DAG）として再構築し、SI 単位系・不変条件（統一水位面 `z_water`・流線関数 $\Psi$・PFT 連続分布・風成積雪 SWE）を検証。
3. **Step 2（描画・UI 再構築）**：`scene_map.js` および HTML/CSS を Layer 6 描画仕様と新レスポンシブ UI（PC / タブレット / スマホ）へ刷新し、良質資産（古地図・3Dヘックス・地名編集）を統合。
4. **Step 3（検証・最適化・公開）**：全スタイル・PC/スマホ表示・パフォーマンス（生成 2.0〜3.0 秒目安）・コンソールエラーゼロを確認し、`CLAUDE.md` の手順に従ってコミット・`main` マージ＆プッシュ・公開URL報告を完了。

---

# 2. 架空地図シミュレーター仕様書（ver 2.0）

---

## 2-1. 新地形生成ルール

# 架空地図シミュレーター 再設計仕様書（Layer 0–6 数式・実装仕様）

本ドキュメントは、Claude Code が意図を誤解せず、物理的整合性と自然な視覚表現を両立して実装するための厳密な数式・一次資料・データ契約・不変条件を定義する。

---

## 0. 全体アーキテクチャ制約・不変条件（Invariants）

Claude Code は実装全体を通じて以下の制約を厳守すること。

1. **一方向データフロー（DAG）の厳守**
   - 下位レイヤは上位レイヤの出力データを**読み取り専用**として参照する。
   - 上位レイヤの配列を後から書き換える処理（例：描画層での強制平坦化、後段での海抜 $0\text{ m}$ 上書き）は一切禁止する。
   - 物理的フィードバックが必要な過程（例：河川侵食・河道掘削・エスチュアリー形成）はすべて **Layer 3 内部**で完結させ、確定後の `z_topo` と `z_water` のみを下位へ渡す。
2. **SI 単位系および物理量の統一**
   - 標高・水深・川幅・セル幅の計算は原則としてメートル（$\text{m}$）またはキロメートル（$\text{km}$）、気温は摂氏（$^\circ\text{C}$）、降水量は $\text{mm/month}$ または $\text{mm/year}$、風速・海流は $\text{m/s}$ で統一する。
   - 正規化値（$0 \sim 1$）を使うのは無次元量（岩石硬度 $R$、被覆率、湧昇強度、相対湿度）に限定する。
3. **技術スタック・パフォーマンス制約**
   - Vanilla JS + Canvas 2D / WebGL のみ。外部ライブラリ不可。
   - すべての空間場は `Float32Array` / `Uint8Array` / `Int32Array` で保持し、反復計算用の作業配列は再利用して GC 負荷を抑える。
   - 全シード生成（Layer 0〜4）はブラウザ上で $2.0 \sim 3.0\text{ s}$ 以内を目標とする。

---

## Layer 0：空間基盤・測地系

### 一次資料
- Cooper, P. I. (1969). *Solar Energy*, 12, 333–346.（太陽赤緯）
- Snyder, J. P. (1987). *Map Projections — A Working Manual*, USGS Prof. Paper 1395.（緯度・距離換算）

### 計算式
- **スケール定義（大陸スケール対応）**：
  - 地形タイプ別図幅 $L_{\text{map}}$：孤島 $90 \sim 120\text{ km}$、群島・半島 $300 \sim 500\text{ km}$、大陸沿岸・海峡 $1200 \sim 1800\text{ km}$、**大陸（拡張枠） $3000 \sim 6000\text{ km}$**。
  - 基本セル幅：$\Delta x = (L_{\text{map}} \times 1000) / G_W\ [\text{m}]$。
- **広域パディング領域**：
  - 気候・海流用の粗グリッド（倍率 $C_F = 3$、表示領域 $W_c \times H_c$）の上下左右に各 $25\%$ のパディング（$P_x, P_y$）を付与した広域グリッド $W_{\text{pad}} \times H_{\text{pad}}$ を定義する。
- **セル単位の緯度 $\phi(y)$ とコリオリパラメータ $f(y)$**：
  $$\phi(y) = \text{clamp}\left(\phi_c + \left(0.5 - \frac{y}{H_{\text{pad}}}\right)\frac{L_{y,\text{pad}}}{111.32},\ -75^\circ,\ +75^\circ\right)$$
  $$f(y) = 2\Omega \sin\phi(y), \quad \Omega = 7.2921 \times 10^{-5}\ \text{rad/s}$$
  - $\beta$ 効果（コリオリ力の南北勾配）：$\beta(y) = \frac{2\Omega \cos\phi(y)}{R_E}$、地球半径 $R_E = 6.371 \times 10^6\ \text{m}$。
- **月別太陽赤緯 $\delta_m$（各月 15 日の通算日 $n_m$）**：
  $$\delta_m = 23.45^\circ \cdot \frac{\pi}{180} \cdot \sin\left(\frac{2\pi(284 + n_m)}{365}\right)$$

### 出力データ仕様
- `gridMeta`: `{ GW, GH, dx_m, L_map_km, CF, Wc, Hc, Px, Py, Wpad, Hpad }`
- `lat_y`: `Float32Array(Hpad)`（単位：rad および deg 換算可能）
- `coriolis_y`: `Float32Array(Hpad)`（単位：$\text{s}^{-1}$）
- `beta_y`: `Float32Array(Hpad)`（単位：$\text{m}^{-1}\text{s}^{-1}$）
- `solarDecl_m`: `Float32Array(12)`（単位：rad）

### Claude Code 実装制約
- 中心緯度 $\phi_c$ のみで全セルの風系・海流を判定してはならない。必ず `lat_y[y]` と `coriolis_y[y]` を参照し、大陸スケールで複数気候帯（貿易風帯・偏西風帯・亜熱帯還流・亜寒帯還流）が同一マップ内で連続的に切り替わるようにすること。

---

## Layer 1：地殻運動・構造地質・火山

### 一次資料
- Turcotte, D. L., & Schubert, G. (2014). *Geodynamics* (3rd ed.), Cambridge Univ. Press.
- Airy, G. B. (1855). *Phil. Trans. R. Soc.*, 145, 101–104.（アイソスタシー）
- England, P., & Houseman, G. (1986). *J. Geophys. Res.*, 91, 3664–3676.（衝突帯背後の高原）
- DeCelles, P. G., & Giles, K. A. (1996). *Basin Research*, 8, 105–123.（前縁盆地）

### 計算式
- **多段ドメインワーピング（丸い地形の排除）**：
  $$\mathbf{q}(\mathbf{p}) = \text{fBm}(\mathbf{p}), \quad \mathbf{r}(\mathbf{p}) = \text{fBm}(2.6\mathbf{p} + 1.7\mathbf{q}(\mathbf{p})), \quad \mathbf{p}' = \mathbf{p} + w_1 \mathbf{q} + w_2 \mathbf{r}$$
  - 円形距離減衰・ガウス隆起マスクは使用禁止。すべてのノイズと陸地骨格は歪めた座標 $\mathbf{p}'$ で評価する。
- **岩石硬度（侵食耐性）$R(x,y) \in [0, 1]$**：
  $$R(x,y) = \text{clamp}\left(0.5 + 0.95 \cdot \text{fBm}(1.7\mathbf{p} + 0.35\mathbf{r}),\ 0,\ 1\right)$$
  - 台地・盆地・平野を作る専用の強制平坦化関数は実装禁止。$R$ の空間分布と Layer 3 の侵食・堆積から自然発生させる。
- **クラトン（安定陸塊）と造山帯の二極化**：
  - プレート境界からの符号付き距離 $s\ [\text{km}]$（正＝上盤／内陸側）に対し、クラトン係数 $c = \text{smoothstep}(220, 650, |s|)$ を定義し、クラトン内陸の起伏を $0 \sim 300\text{ m}$ に抑制する。
  - **非対称造山帯（CONV / COLL）**：海溝・前面側（$s < 0$）は急峻（幅 $\sigma_- = 40\text{ km}$）、背面側（$s > 0$）は緩やか（幅 $\sigma_+ = 110 \sim 140\text{ km}$）な非対称ガウス隆起 $U(s)$ を与える。
  - **チベット型高原（COLL / 大規模 CONV 背弧）**：幅 $W_p = \text{clamp}(0.24 L_{\text{map}}, 120, 420)\text{ km}$、高度 $2000 \sim 4500\text{ m}$ の高地ブロックを形成する。
  - **前縁盆地（Foreland Basin）**：造山帯前面 $s \in [-380, -35]\text{ km}$ に沈降帯を形成する。
- **ダイナミック地形 `dyn` $\in [0, 1]$ とソフトクランプ**：
  $$z_{\text{clamped}}(z) = \begin{cases} z & (z \le z_k) \\ z_k + (z_{\text{top}} - z_k) \tanh\left(\frac{z - z_k}{z_{\text{top}} - z_k}\right) & (z > z_k) \end{cases}$$
  - $z_k = 4000\text{ m}$、$z_{\text{top}} = 7200\text{ m}$。ハードクランプ（`Math.min`）による山頂の平坦化を禁止する。
- **異方性ノイズと海岸高フラクタル化**：
  - プレート境界の接線方向（走向場）に沿って $4:1$ に引き伸ばした稜線ノイズを海面付近（$|z| < 300\text{ m}$）へ加算し、鋭い半島・細長い海峡を形成する。

### 出力データ仕様
- `z_base`: `Float32Array(GW * GH)`（単位：$\text{m}$、$-7500 \sim +7200\text{ m}$）
- `z_base_pad`: `Float32Array(Wpad * Hpad)`（パディング外周も同一シードで連続評価した粗標高 [$\text{m}$]）
- `rock_hard`: `Float32Array(GW * GH)`（無次元 $R \in [0, 1]$）
- `uplift_U`: `Float32Array(GW * GH)`（隆起量 [$\text{m}$]）
- `stress`: `Float32Array(GW * GH)`（圧縮 $+$ / 引張 $-$）
- `plateId`, `btype`: `Uint8Array(GW * GH)`
- `faultLines`: 断層・境界ポリライン配列
- `volcanoes`: `Array<{ x, y, type, R_km, h_m, act }>`
- `geothermal`: `Float32Array(GW * GH)`（地熱補正 [$^\circ\text{C}$]）

---

## Layer 2：大気・海洋大循環と12ヶ月気候

### 一次資料
- Ekman, V. W. (1905). *Ark. Mat. Astron. Fys.*, 2(11).（エクマン輸送）
- Sverdrup, H. U. (1947). *PNAS*, 33, 318–326.（スヴェルドラップ平衡）
- Stommel, H. (1948). *Trans. AGU*, 29, 202–206 / Munk, W. H. (1950). *J. Meteorol.*, 7, 80–93.（西岸強化・順圧流線関数）
- Stam, J. (1999). *SIGGRAPH '99*.（Helmholtz 非発散射影・セミラグランジュ移流）
- Smith, R. B., & Barstad, I. (2004). *J. Atmos. Sci.*, 61, 1377–1391.（地形性降雨）
- ICAO (1993) / ISO 2533:1975.（気温減率 $6.5^\circ\text{C/km}$）
- Holdridge, L. R. (1947). *Science*, 105, 367–368.（$PET$）

### 計算式
1. **12ヶ月 大域季節風 $\mathbf{W}_{g,m}$**（広域グリッド `Wpad × Hpad`）：
   - 緯度 $\phi(y)$ と太陽赤緯 $\delta_m$ から、貿易風（$|\phi| < 30^\circ$）・偏西風（$30^\circ \le |\phi| < 60^\circ$）・極偏東風（$|\phi| \ge 60^\circ$）の帯状風を連続関数で定義する。
   - 広域陸地率 $L_{\text{land}}$ の勾配 $\nabla L_{\text{land}}$ に季節振幅を掛けたモンスーン成分（夏：海$\to$陸、冬：陸$\to$海）と、移動性高低気圧・カールノイズを加算する。
2. **定常風成海流：順圧流線関数 $\Psi$（Stommel–Munk 方程式の緩和法）**：
   - 場当たり的な沿岸距離減衰を廃止し、年平均風応力 $\boldsymbol{\tau} = \rho_a C_d |\mathbf{W}_g| \mathbf{W}_g$ の回転（カール）から、海域で以下の楕円型偏微分方程式を SOR（逐次過緩和）法で解く：
     $$A_H \nabla^2 \Psi - r \nabla^2 \Psi_{\text{fric}} - \beta(y) \frac{\partial \Psi}{\partial x} = -\frac{1}{\rho_0 H_0} (\nabla \times \boldsymbol{\tau})_z$$
   - 境界条件：**すべての陸地セルで $\Psi = 0$**（ディリクレ境界条件）。
   - 流速算出：$c_u = -\frac{\partial \Psi}{\partial y},\ c_v = \frac{\partial \Psi}{\partial x}$。これにより、西岸強化（大陸東岸の強い暖流・西岸の寒流）と海岸線に沿った非発散の回り込みが自動的に保証される。
3. **月別吹送流・沿岸湧昇（1ヶ月位相遅れ）**：
   - 前月 $m-1$ の風応力 $\boldsymbol{\tau}_{m-1}$ からエクマン輸送 $\mathbf{M}_{E,m} = \left(\frac{\tau_{y,m-1}}{\rho_0 f(y)},\ -\frac{\tau_{x,m-1}}{\rho_0 f(y)}\right)$ を算出する（赤道付近は $|f| \ge f_{\min}$ で安定化）。
   - 海岸の沖向き法線 $\mathbf{n}_{\text{off}}$ に対し、湧昇強度 $\text{upw}_m = \text{clamp}\left(\frac{\mathbf{M}_{E,m} \cdot \mathbf{n}_{\text{off}}}{M_0},\ 0,\ 1\right) \exp(-d_{\text{coast}}/70\text{ km})$。
   - 海面水温偏差 $\Delta T_{\text{sea},m}$：流線に沿った南北移流（赤道側からの流入＝正、極側からの流入＝負）に $-3.8 \cdot \text{upw}_m$ を加算し、$[-5^\circ\text{C}, +5^\circ\text{C}]$ に収める。
4. **局所気温 $T_m$ と局所気流 $\mathbf{W}_m$**：
   - 標高減率 $-0.0065 \cdot \max(0, z_{\text{base}})$、$\Delta T_{\text{sea},m}$ の沿岸拡散、地熱 `geothermal`、大陸度による年較差、斜面日射を合成する。
   - 局所気流 $\mathbf{W}_m$ は、山塊ブロッキング後に Helmholtz 射影（Stam 1999）で非発散化し、山脈を迂回させる。
5. **水蒸気輸送・降水量 $P_m$**：
   - 広域グリッドでセミラグランジュ移流（150ステップ）を実行する。
   - 海上蒸発速度 $\propto (1 + 0.07 \Delta T_{\text{sea},m})$、大気安定度 $\propto \text{clamp}(1 + 0.09 \Delta T_{\text{sea},m}, 0.45, 1.3)$、地形性凝結 $\propto \max(0, \mathbf{W}_m \cdot \nabla z_{\text{base}})$。
   - 完了後、中央の表示領域（`Wc × Hc`）のみをクロップして保持する。

### 出力データ仕様（すべて表示領域クロップ済）
- `wind_m`: `Float32Array(12 * 2 * Wc * Hc)`（単位：$\text{m/s}$）
- `curr_m`: `Float32Array(12 * 2 * Wc * Hc)`（単位：$\text{m/s}$）
- `sst_anom_m`: `Float32Array(12 * Wc * Hc)`（単位：$^\circ\text{C}$）
- `upwelling_m`: `Float32Array(12 * Wc * Hc)`（無次元 $[0, 1]$）
- `temp_m`: `Float32Array(12 * GW * GH)`（単位：$^\circ\text{C}$）
- `precip_m`: `Float32Array(12 * GW * GH)`（単位：$\text{mm/month}$）
- `humidity_m`: `Float32Array(12 * Wc * Hc)`（無次元 $[0, 1]$）
- `pet_m`: `Float32Array(12 * GW * GH)`（単位：$\text{mm/month}$、Holdridge 式 $PET_m = \frac{58.93}{12} \text{clamp}(T_m, 0, 30)$）

---

## Layer 3：水文・地形進化・海岸プロセス

### 一次資料
- Turc, L. (1954) / Pike, J. G. (1964). *J. Hydrology*, 2, 116–123.（年流出量）
- Barnes, R., Lehman, C., & Mulla, D. (2014). *Computers & Geosciences*, 62, 117–127.（Priority-Flood）
- Tarboton, D. G. (1997). *Water Resources Research*, 33(2), 309–319.（$D\infty$ 流向・流域面積）
- Braun, J., & Willett, S. D. (2013). *Geomorphology*, 180–181, 170–179.（陰解法 Stream Power）
- Exner, F. M. (1925).（土砂堆積・扇状地・盆地埋積）
- Finnegan, N. J. et al. (2005). *Geology*, 33(3), 229–232.（勾配依存川幅）
- Murray, A. B., & Paola, C. (1994). *Nature*, 371, 54–57.（網状流路セルラーモデル）
- Liang, M., Voller, V. R., & Paola, C. (2015). *Earth Surf. Dyn.*, 3, 67–86.（DeltaRCM）
- Savenije, H. H. G. (2005). *Salinity and Tides in Alluvial Estuaries*, Elsevier.（エスチュアリー拡幅）
- Sunamura, T. (1992) / USACE (1984) *Shore Protection Manual*.（海食崖・CERC 沿岸漂砂）

### 計算式・統合プロセス
1. **流出と $D\infty$ 流域解析**：
   - Turc–Pike 流出量：$Q_{\text{yr}} = \frac{P_{\text{yr}}}{\sqrt{1 + (P_{\text{yr}} / PET_{\text{yr}})^{-2}}}$。
   - Priority-Flood で窪地を解決し、各窪地の**溢流点標高**を固有の湖面標高 $z_{\text{lake}}$ として記録する。
   - $D\infty$ 法で連続流向角 $\theta_{\text{flow}} \in [0, 2\pi)$ と隣接 2 セルへの流量按分を行い、物理流域面積 $A\ [\text{km}^2]$ と流量 $Q\ [\text{m}^3/\text{s}]$ を算出する。
2. **河川侵食・堆積・海岸変形**：
   - Stream Power 侵食：$E = K(R) A^{0.5} S^{1.0}$、$K(R) = K_0 (0.2 + 1.6(1 - R))$（陰解法 5 反復）。
   - Exner 堆積：運搬能力 $K_c A S$ を超える土砂を扇状地・盆地床へ堆積。
   - 波浪曝露 `expo` に基づく海食崖後退（Sunamura）および CERC 式沿岸漂砂による砂嘴・ラグーン形成。
3. **河川グラフ抽出・実寸川幅・分流・河口**：
   - $D\infty$ 流向場のサブセル流線追跡により、合流トポロジを保持した `riverGraph` を構築する。
   - Finnegan 実寸川幅：$W_{\text{m}} = c_W Q^{0.42} S^{-0.22}\ [\text{m}]$（分散を広げ、急峻な渓谷と大河下流の対比を明確化）。
   - 網状区間（Leopold–Wolman 判別）では Murray–Paola セルラーモデルを局所実行し、主要河口（最大 5 箇所、低波浪）では簡易 DeltaRCM を局所実行して分流ネットワークとデルタ陸地を生成する。
   - 非デルタ河口には Savenije 指数拡幅則を適用する：
     $$W(x) = W_r + (W_m - W_r)\exp\left(-\frac{x}{L_b}\right)$$
4. **地形標高 `z_topo` と統一水位面 `z_water` の完全整合（最重要）**：
   - `riverGraph` の経路・実寸幅 $W_{\text{m}}$・Savenije 漏斗を用いて、`z_topo` の河床を掘り込む。河口区間では河床を海面下（$-2 \sim -10\text{ m}$）へ滑らかに接続する。
   - 全セルの統一水位面 `z_water` を以下の単一ルールで確定する：
     - **海**：`z_water = 0`（`z_topo <= 0` かつ外洋連結）
     - **湖**：`z_water = z_lake`（湖底 `z_topo = z_lake - depth`、絶対に $0\text{ m}$ にしない）
     - **河川・河口**：`z_water = max(0, z_bed + h_river)`（河口で $0\text{ m}$ に連続収束）
     - **陸**：`z_water = NaN`
   - 河道幅 $W_{\text{m}}$ と氾濫原幅 $B$ に応じて土壌水分 $S(x,y) = A_{\text{seep}}(W_{\text{m}}) \exp(-d / L_s(B, W_{\text{m}}))$ を算出する。
   - 地形変化に伴う気温 $T_m$ の標高減率差分のみを `temp_m` へ反映し、風下への火山降灰 `ash` と溶岩流 `lava` を確定する。

### 出力データ仕様
- `z_topo`: `Float32Array(GW * GH)`（最終確定標高：河床・湖底・海底含む [$\text{m}$]）
- `z_water`: `Float32Array(GW * GH)`（統一水位面 [$\text{m}$]、陸は `NaN`）
- `water_type`: `Uint8Array(GW * GH)`（0:陸, 1:海, 2:淡水湖, 3:塩湖, 4:潟湖, 5:河道・河口）
- `slope`, `aspect`: `Float32Array(GW * GH)`（[rad]）
- `sediment_depth`: `Float32Array(GW * GH)`（堆積厚 [$\text{m}$]）
- `soil_moisture`: `Float32Array(GW * GH)`（土壌水分供給 $S$ [$\text{mm/year}$]）
- `flow_acc`, `flow_dir`: `Float32Array(GW * GH)`（$A$ [$\text{km}^2$], $\theta_{\text{flow}}$ [rad]）
- `riverGraph`: 階層的河川グラフ（頂点・実寸幅 $W_{\text{m}}$・水位・流量・Strahler次数・網状/デルタ分流・旧河道）
- `coastal_feats`: 波浪曝露・海食崖・砂丘・リアス・自然堤防・後背湿地・河岸段丘フィールド

### Claude Code 実装制約
- **描画層での「$z \le 0$ 強制切断」に依存してはならない**。`z_topo` と `z_water` の交差そのものが河口・海岸線となるため、河川が海上へ突き抜ける現象をデータ構造レベルで根絶すること。
- 湖の `z_topo` を $0\text{ m}$ 以下に落としてはならない。必ず `z_water[i] = z_lake`、`z_topo[i] = z_lake - depth` とし、水深は常に `z_water[i] - z_topo[i]` で計算すること。

---

## Layer 4：土壌・植生（PFT）・積雪

### 一次資料
- Jenny, H. (1941). *Factors of Soil Formation*, McGraw-Hill.
- Prentice, I. C. et al. (1992). *J. Biogeography*, 19, 117–134.（BIOME / PFT 連続植生モデル）
- Middleton, N., & Thomas, D. (1992). UNEP.（乾燥指数 $AI$）
- Risser, P. G. (1995). *BioScience*, 45, 318–325.（エコトーン距離遷移）
- Hock, R. (2003). *J. Hydrology*, 282, 104–115.（度日法積雪・融雪）
- Liston, G. E., & Sturm, M. (1998). *J. Glaciology*, 44(148), 498–516.（風による雪の再配分）
- Winstral, A., Elder, K., & Davis, R. E. (2002). *J. Hydrometeorology*, 3, 524–538.（風上比高 $S_x$）

### 計算式
1. **L1：土壌組成 `soil_comp`（4成分和 $= 1$）**：
   - `rock`（傾斜 $\theta$ と岩石硬度 $R$）、`volc`（溶岩・降灰）、`coarse`（砂礫：扇状地・砂丘・低 $AI$ 乾燥域）、`fert = 1 - rock - volc - coarse`（肥沃土：沖積堆積 `sediment_depth` で強化）。
   - 肥沃度 `soil_fert` と保水性 `soil_whc` を土壌組成の重み付き和で算出する。
2. **乾燥指数 $AI$**：
   $$AI = \frac{P_{\text{yr}} + S}{PET_{\text{yr}}} \cdot (1 + 0.25 \cdot \text{ash})$$
3. **L2：6種 PFT の連続出現確率 `pft_cover` とエコトーン距離遷移**：
   - 6種の PFT（0:常緑広葉, 1:落葉広葉, 2:針葉樹, 3:草原/ステップ, 4:湿地植生, 5:ツンドラ/低木）ごとに、気温（年平均・最暖月・最寒月）・$AI$・`soil_fert`・`soil_whc` から基本適性 $p_k^{(0)} \in [0, 1]$ を算出する。
   - **距離エコトーン**：樹木系 PFT の合計適性 $p_{\text{tree}}^{(0)}$ を半径 $2.5\text{ km}$ で空間平滑化した $F_n$ と、乾燥・裸地ポテンシャルを半径 $6\text{ km}$ で平滑化した $D_n$ を用い、隣接バイオームからの距離遷移を適用する：
     $$p_{\text{tree}} = \max\left(p_{\text{tree}}^{(0)},\ 0.8 F_n \cdot \text{smoothstep}(0.12, 0.40, AI)\right) \cdot \left(1 - 0.8 D_n \left(1 - 0.5\,\text{smoothstep}(0.60, 0.95, p_{\text{tree}}^{(0)})\right)\right)$$
   - これにより、森林に隣接する草原には距離に応じて疎林が滲み出し、荒野の河川沿いは周囲の乾燥域 $D_n$ と土壌条件によって過度な密林化が抑制される。
4. **L3：風成積雪 `snow_swe_m`（月別 SWE [$\text{mm}$]）**：
   - 気温 $T_m \le 1.5^\circ\text{C}$ の降水を降雪とし、風速場 $\mathbf{W}_m$・大気湿度 `humidity_m`・地形勾配から以下を適用する：
     - **風上斜面増加**：$\text{sw} = \hat{\mathbf{W}}_m \cdot \nabla z_{\text{topo}} > 0$ の斜面で降雪量を $\times (1 + 1.1\,\text{smoothstep}(0.006, 0.08, \text{sw})\,\text{smoothstep}(15, 120, P_m))$ 倍。
     - **ウインドスカー（稜線吹雪）**：凸度 `ridge` と風速 $|\mathbf{W}_m|$ が大きい尾根で降雪・積雪を削り、岩肌を露出させる。
     - **風下吹きだまり**：風上比高 $S_x$（Winstral 2002）が大きい風下斜面へ、風上側で削られた雪の一部を加算する。
   - 融雪は度日法（$3.5\text{ mm}/(^\circ\text{C}\cdot\text{day})$）で計算し、水域（`water_type != 0`）には積雪を置かない。

### 出力データ仕様
- `soil_comp`: `Float32Array(4 * GW * GH)`（`[fert, coarse, rock, volc]`）
- `soil_fert`, `soil_whc`: `Float32Array(GW * GH)`
- `aridity_AI`: `Float32Array(GW * GH)`
- `pft_cover`: `Float32Array(6 * GW * GH)`（各 PFT の期待被覆確率 $[0, 1]$）
- `phenology_m`: `Float32Array(12 * 2 * GW * GH)`（`[葉緑活性/紅葉位相, 草本乾燥度]`）
- `snow_swe_m`: `Float32Array(12 * GW * GH)`（積雪水量 SWE [$\text{mm}$]）
- `ice_cover_m`: `Float32Array(12 * GW * GH)`（氷河・湖氷・海氷被覆率 $[0, 1]$）
- `biome_id`: `Uint8Array(GW * GH)`（オーバーレイ・ホバー表示専用の事後分類ラベル）

### Claude Code 実装制約
- **代表 `biome_id` による色塗り分けを禁止する**。航空写真の地表合成は必ず連続値である `soil_comp`・`pft_cover`・`phenology_m`・`snow_swe_m` のみから行うこと。

---

## Layer 5：【次フェーズ拡張枠】居住適性・集落・交通網

### 一次資料（次フェーズ実装用）
- Christaller, W. (1933). *Die zentralen Orte in Süddeutschland*.（中心地理論）
- Tobler, W. (1993). NCGIA Tech. Report 93-1.（傾斜依存の移動速度関数 $v = 6\exp(-3.5|\tan\theta + 0.05|)$）
- Reilly, W. J. (1931). *The Law of Retail Gravitation*.（重力モデル）

### データインターフェース契約
- Layer 5 は Layer 1〜4 の出力（`z_topo`, `slope`, `water_type`, `riverGraph`, `coastal_feats`, `soil_fert`, `temp_m`, `precip_m`, `snow_swe_m`）のみを入力とする。
- 出力予定：`habitability`, `settlements`, `roadNetwork`, `seaRoutes`, `landuse_human`（農地・市街地マスク）。

---

## Layer 6：多解像度レンダリング・視覚化（LOD）

### 一次資料
- Horn, B. K. P. (1981). *Proc. IEEE*, 69(1), 14–47.（3x3 窓による法線・ヒルシェード）
- Catmull, E., & Rom, R. (1974).（分離型双三次補間）
- Douglas, D. H., & Peucker, T. K. (1973). *Cartographica*, 10, 112–122.（古地図の抽象度簡略化）

### 計算式・描画ルール
1. **水面・河川の一元描画**：
   - 水域判定は `water_type != 0` および水深 $d = z_{\text{water}} - z_{\text{topo}} > 0$ で統一する。
   - 河川の実寸描画幅は `px = W_m / (dx_view_m_per_px)` とし、上限キャップを設けない。河口付近は `z_water` の連続性と水深 $d$ に応じて川色から浅海色へ滑らかに遷移させる。
2. **航空写真の物理光学合成（塗り絵の排除）**：
   - 下地色 $\mathbf{C}_{\text{soil}}$：`soil_comp` 4成分の加重平均＋微細粒子ノイズ。
   - 植生被覆の確率的展開：解像可能なスケールの 2 オクターブ空間ノイズ $N_{\text{veg}}(\mathbf{x})$（林分 $\approx 4\text{ km}$、樹冠群 $\approx 0.7\text{ km}$）を用い、各 PFT の被覆マスク $M_k = \text{smoothstep}(1 - p_k - e, 1 - p_k + e, N_{\text{veg}})$（$e = 0.08 + 0.68 p_k(1 - p_k)$）を生成する。セル幅で解像できない高周波オクターブは期待値 $p_k$ へ縮退させ、縮尺を変えても全体の緑被率を保存する。
   - 季節色調は `phenology_m` で変調し、最後に `snow_swe_m`（SWE に応じた透過度）と `ice_cover_m` を重ね、Horn (1981) の法線によるヒルシェードおよび `humidity_m` に応じた大気霞を適用する。
3. **ズーム時 LOD（ビューポート限定・デバウンス）**：
   - 基盤標高 `z_topo` と気候場は Catmull–Rom 双三次補間で拡大し、微細起伏ノイズは海面付近（$|z_{\text{topo}}| \to 0$）および湖面（`water_type == 2..4`）で振幅を $0$ に減衰させ、海岸線・湖岸線のズレを防ぐ。
   - 追加する細密小支流は $D\infty$ で物理流域面積 $A \ge 2.5\text{ km}^2$ のみ抽出し、`riverGraph` の本流・主要支流と合流させる。
4. **3D ヘックス・古地図・重畳データ**：
   - 3D ヘックスの柱高は `Math.max(z_topo, z_water)`（水面込み地表）を使用し、湖は `z_lake` の高さの水色柱として描画する。陸地最低高度帯は内陸と同じ灰白色パレットに統一する。
   - 古地図はズーム時に再計算せず、`abstract` スライダーで Douglas–Peucker 簡略化＋Chaikin 平滑化を適用し、「高精細再描画」ボタン押下時のみ現在倍率でベクター線を引き直す。

---

## 2-2. 新UIルール（PC・タブレット・スマホ対応 実装仕様）

### 一次資料（UI・情報設計・可視化原則）
- Hick, W. E. (1952) / Hyman, R. (1953).（選択肢数と意思決定時間）
- Cowan, N. (2001). *Behavioral and Brain Sciences*, 24(1), 87–114.（短期記憶チャンク数）
- Fitts, P. M. (1954). *J. Exp. Psychol.*, 47(6), 381–391.（ターゲット距離・サイズ最適化）
- Norman, D. A. (1988 / 2013). *The Design of Everyday Things* / Nielsen, J. (1994). *Usability Engineering*.（誤操作防止・責務分離）
- Shneiderman, B. (1996). *IEEE VL*, 336–343.（Overview → Zoom & Filter → Details-on-Demand）
- Tufte, E. R. (1983).（Data-Ink Ratio・視覚ノイズ削減）
- Munzner, T. (2014). *Visualization Analysis and Design*, CRC Press.（面チャネル排他・ベクター/動線複数重畳）
- Tidwell, J., Brewer, C., & Valencia, A. (2020). *Designing Interfaces* (3rd ed.).（Canvas-First・Progressive Disclosure）
- Wertheimer, M. (1923).（ゲシュタルト近接則）

### 1. 共通設計基準・アーキテクチャ不変条件
1. **ブレイクポイントとレイアウト切替**：
   - **PC（`>= 1024px`）**：左＝可変マップキャンバス＋フローティングHUD（占有率 75〜80%、サイドパネル閉時 100%）／右＝固定サイドインスペクタ（幅 `312px`、開閉トグル付）。
   - **タブレット（`768px 〜 1023px`）**：全画面マップキャンバス＋右オーバーレイ引き出しパネル（幅 `300px`、初期閉）。
   - **スマホ（`< 768px`）**：全画面マップキャンバス（`100vw × 100dvh`）＋上部スリムHUD（`44px`）＋下部3段階スナップボトムシート（初期閉時 キャンバス占有率 88%以上）。
   - **横画面スマホ フォールバック（`< 768px` かつ `max-height: 500px`）**：ボトムシートではなく右サイド引き出しドロワー（幅 `280px`、初期閉）へ自動切替。
2. **Single Source of Truth（DOM 二重管理の禁止）**：
   - PC用サイドパネルとスマホ用ボトムシートでコントロール DOM を二重生成しない。同一のタブ中身コンポーネント（`表示` / `生成` / `道具`）を CSS レイアウトおよびコンテナ切替のみで両モードに展開し、リサイズ・画面回転時に入力状態や選択レイヤーが失われないようにする。
3. **宣言的レジストリ設計（Layer 5 拡張スロット予約）**：
   - 以下の4項目はすべて宣言的な設定配列（レジストリ）から動的生成し、将来 Layer 5（集落・交通網）を追加する際に配列エントリを有効化／追加するだけで PC・スマホ両UIへ自動反映される構造とする：
     - `BASE_LAYER_REGISTRY`（ベース面レイヤー定義）
     - `VECTOR_OVERLAY_REGISTRY`（ベクター・動線オーバーレイ定義）
     - `GENERATION_SECTIONS`（`生成` タブのセクション定義）
     - `TOOL_SECTIONS`（`道具` タブのツール定義）
4. **視覚デザイン規則・ノイズ削減**：
   - ダークGISトーンを維持：背景 `#0b1117`、サーフェス `rgba(14, 21, 29, 0.88)` + `backdrop-filter: blur(10px)`、境界線 `rgba(148, 163, 184, 0.16)`、アクティブアクセント `#22d3ee`。
   - **全項目の `?` アイコンを廃止**。補足説明を持つラベルには控えめな点線下線（`border-bottom: 1px dotted rgba(148, 163, 184, 0.45)`）を付与し、PC はホバーツールチップ、スマホはラベルタップでミニ説明ポップアップを表示する。
5. **非表示時の計算・描画停止（バッテリー最適化）**：
   - 12ヶ月リングや地点詳細インスペクタが閉じている間は、それらの SVG 再描画を停止する。
   - ベクターオーバーレイの `気流`・`海流` が両方 OFF かつ季節自動再生が停止中の場合、2D モードの `requestAnimationFrame` ループを完全停止する。

### 2. 確定した表示データ構造（Munzner 2層分離）
航空写真モードのデータ可視化は、視覚チャネルの競合を防ぐため **「A. ベース面レイヤー（排他1種）」** と **「B. ベクター・動線オーバーレイ（複数同時ON/OFF可）」** に厳密に分離する。

#### A. ベース面レイヤー（排他・単一選択｜3×3 グリッド）
※重複分布を排した直交構成。不透明度スライダー（`0〜100%`）をブロック直下に常設し、`なし` 選択時は `disabled` ＋ `opacity: 0.35` としてレイアウトシフトを防ぐ。

| # | ID | 表示ラベル | 参照データ（V2物理層） | 描画仕様・凡例 |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `none` | **なし** | Layer 6 光学合成 | デフォルト（トゥルーカラー航空写真） |
| 2 | `elev` | **標高・水深** | `z_topo`, `z_water`, `water_type` | $-7000 \sim +7200\text{ m}$ 陰影付。湖は青緑ランプで海と区別。凡例付 |
| 3 | `tect` | **地殻応力** | `stress`, `uplift_U` | 圧縮（暖色）／引張（寒色）の力の場ヒートマップ |
| 4 | `soil` | **土壌組成** | `soil_comp`, `soil_fert` | 肥沃土・砂礫・裸岩・火山性の組成マップ |
| 5 | `temp` | **気温** | `temp_m`（選択月／年平均） | 温度ランプ＋$0^\circ\text{C}$ 凍結線強調 |
| 6 | `prec` | **降水量** | `precip_m`（選択月／年合計） | 降水ランプ＋雨陰域（周辺40km平均60%未満）破線 |
| 7 | `sst` | **海面水温** | `sst_anom_m`, `upwelling_m` | 海域専用：$\Delta T_{\text{sea}}$ 暖流/寒流＋沿岸湧昇域の強調 |
| 8 | `biome` | **バイオーム** | `biome_id` | 生態区分の要約カテゴリ色分け |
| 9 | `habit` | *(予約)* 居住適性 | *(Layer 5 予約)* | レジストリ定義のみ保持し `enabled: false`（UI非表示） |

#### B. ベクター・動線オーバーレイ（複数同時 ON/OFF｜トグルチップ群）
ベース面レイヤーと独立して任意の組み合わせで重畳可能（例：「標高・水深」＋「気流」＋「地殻・火山」）。

| ID | 表示ラベル | 参照データ | 描画内容 |
| :--- | :--- | :--- | :--- |
| `wind` | **気流** | `wind_m`（選択月） | 白色流線パーティクルアニメーション |
| `curr` | **海流** | `curr_m`, `sst_anom_m`（選択月） | 暖流（赤）／寒流（青）流線パーティクル |
| `crust` | **地殻・火山** | `faultLines`, `btype`, `volcanoes` | 収束▲・発散｜・横ずれ⇀記号、断層破線、火山アイコン |
| `contour` | **等高線** | `z_topo`, `z_water` | 海岸線 $0\text{ m}$、大陸棚 $-200\text{ m}$、主曲線 |
| `hydro` | **水系・分水嶺** | `riverGraph`, `flow_acc` | Strahler 次数別の河道強調・主要流域界 |
| `labels` | **地名** | 共有地名リスト | 編集可能な地名ラベル（デフォルト ON） |
| `civ` | *(予約)* 都市・交通 | *(Layer 5 予約)* | レジストリ定義のみ保持し `enabled: false`（UI非表示） |

### 3. PC画面レイアウト仕様（`>= 1024px`）

```
+-----------------------------------------------------------------------------+
| MENU  GRAPHICS LAB                                  [01 架空地図] [02 2D風景] | ← 既存ヘッダー (44px・保全)
+---------------------------------------------------------+-------------------+
| [古地図 | 航空写真 | 3Dヘックス]           [ 7月(夏) ▾ ] | [表示][生成][道具] | ← 右パネル上部固定タブ (40px)
|  1:1,200,000 · 42°N · 1280km              (12ヶ月リング |-------------------|
|                                            展開ドック)  |                   |
|                                                         |  選択中タブの内容  |
|                       MAP CANVAS                        |  (スクロール最小)  |
|                      (flex: 1)                          |                   |
|                                                         |  ※左縁に開閉 [›]  |
| +------------------------+                              |                   |
| | 地点詳細インスペクタ    |                              |                   |
| | (クリック固定時のみ)   |                              |                   |
| | [12ヶ月雨温図 SVG]     |                              |                   |
| | 土壌バー / PFTバー     |                              |                   |
| +------------------------+                              |-------------------|
| [ 凡例バー: -7000 〜 +7200 m ]   [ - | ×1.0 | + | 全図 ] | seed:722885ec[📋][⟳]| ← 下部固定フッター (48px)
+---------------------------------------------------------+-------------------+
```

1. **キャンバス上フローティングHUD（`z-index: 10〜20`）**：
   - **左上**：スタイル切替セグメント（`古地図` / `航空写真` / `3Dヘックス`）＋ 1行ステータス（縮尺・図幅 km・中心緯度）。
   - **右上**：12ヶ月季節リングHUD（直径 `156px` SVG、クリック/ドラッグで 1〜12月・中央で年平均）。右上ボタンで1行ピル（`7月 · 夏 ▾`）へ折りたたみ可。下部中央に極小の `[▶ / ⏸]` 季節自動再生トグルを配置。
   - **左下（下段）**：凡例バー（ベース面レイヤーが `none` 以外の時のみ表示、最大幅 `360px`）。
   - **左下（上段）**：地点詳細インスペクタ（Shneiderman の Details-on-Demand）：
     - **ホバー時**：カーソル追従の軽量ミニチップ（座標・標高/水深〔湖は湖面標高＋水深〕・選択月気温/降水・代表バイオーム・**地形特記**）。
     - **クリック時**：対象地点にピンを立て、左下に幅 `280px` の詳細カードを固定表示。内容：① **12ヶ月雨温図 SVG**（気温折れ線＋降水棒グラフ＋積雪 SWE）、② **土壌4組成横積みバー**（肥沃土/砂礫/裸岩/火山性）、③ **PFT 構成横積みバー**、④ **水文・地質メトリクス**（流域面積 $\text{km}^2$・実寸川幅 $\text{m}$・乾燥指数 $AI$・岩石硬度 $R$・地殻応力 $\sigma$）、⑤ *(Layer 5 予約領域)* 立地・居住適性内訳。`[×]` または `Esc` で閉じる。
   - **右下**：カメラ・縮尺HUD。2D時は `[-]` `×1.0` `[+]` `[全図]`（高さ `32px` 横1列）、3Dヘックス時は `[視点・焦点リセット]` へ自動切替。
2. **右サイドインスペクタ（幅 `312px`、開閉トグル付）**：
   - **上部固定タブ**：`表示`（初期選択・再計算なし）／`生成`（独立変数・再計算あり）／`道具`（編集・破壊的操作の隔離）。
   - **`表示` タブ**（選択中スタイルに応じて自動切替）：
     - 航空写真時：ベース面レイヤー（3×3）→ 面の不透明度スライダー → ベクター・動線重畳（複数トグルチップ）。
     - 古地図時：抽象度スライダー → `[高精細再描画]` ボタン → 有効なベクター重畳（`地名` 等）。
     - 3Dヘックス時：3D起伏の強さ → `海の深さを反映` トグル → 3D解像度（`粗` / `中` / `密`）→ `地名タグ表示` トグル。
   - **`生成` タブ**：
     - セクションA（自然地形・気候）：地形タイプ（`ランダム`, `孤島`, `群島`, `半島・湾`, `海峡`, `大陸沿岸`, `大陸`）、`ダイナミック地形`（`0.00〜1.00`）、`中心緯度` スライダー（南北緯度幅を併記）。
     - セクションB（Layer 5 予約スロット）：文明・集落生成用のアコーディオン枠をコード構造上予約（未実装時は非表示）。
   - **`道具` タブ**：
     - `地名配置・編集モード` トグル（ON時はキャンバス上部に「編集中：クリックで追加・ドラッグで移動 [完了]」バナーを表示）。
     - 区切り線の下に危険操作ゾーンとして `[地名を初期化]`（赤系アウトライン＋確認ステップ付）。
     - 将来の計測ツール・出力機能用の予約スロットを構造上確保。
   - **下部固定フッター（`48px`）**：編集可能なシード入力欄（Enter で任意シード再現）＋ `[📋]` コピーボタン ＋ `[⟳ 再生成]` ボタン。
3. **PCキーボードショートカット**：
   - `1` / `2` / `3`：古地図 / 航空写真 / 3Dヘックス切替、`Space`：季節自動再生、`[` / `]`：前月 / 翌月、`0`：全図（視点）リセット、`Tab`：右パネル開閉、`Esc`：詳細カード閉／地名編集解除。

### 4. スマホ画面レイアウト仕様（`< 768px`）

```
+---------------------------------------+ ← env(safe-area-inset-top)
| [古地図|航空|3D]          [ 7月・夏 ▾] | ← 上部スリムHUD (44px)
|  1:1.2M · 42°N                        |
|                                       |
|              MAP CANVAS               |
|            (100vw × 100dvh)           |
|   touch-action: none / ピンチ・パン    |
|                                       |
|                                [全図] | ← 右下丸ボタン (44×44px)
| [ 凡例: -7000 ━━━━━━ +7200 m ]        | ← 凡例 (面レイヤー有効時のみ)
+---------------------------------------+
|              ━━━━━ (ハンドル)          | ← 下部3段階ボトムシート
|  [表示]   [生成]   [道具]   [⟳ 再生成] |   (Collapsed: 64px)
+---------------------------------------+ ← env(safe-area-inset-bottom)
```

1. **タッチ・セーフエリア基準**：
   - 全インタラクティブ要素のタップ領域は最小 `44×44px`、`env(safe-area-inset-top / bottom)` に完全対応。
   - キャンバスへ `touch-action: none` を指定し、ブラウザ標準のピンチズーム・プルリフレッシュを無効化。2D時は1本指パン・2本指ピンチズーム・ダブルタップ2倍拡大、3D時は1本指オービット・2本指ピンチズーム・2本指パンを実装。
2. **下部3段階スナップボトムシート（`z-index: 30`）**：
   - **Collapsed（初期状態：`64px + safe-area`）**：4ボタンのナビバー（`表示` / `生成` / `道具` / `⟳ 再生成`）。
   - **Half（`46dvh`）**：タブタップまたは上スワイプで展開。上半分でマップ変化をリアルタイムに見ながら操作可能。
   - **Full（`84dvh`）**：上スワイプで全展開。シード入力欄（スマホでは `生成` タブ最上部へ配置）の仮想キーボード展開時も操作可能。
   - **操作競合防止**：スライダードラッグ中はボトムシートの上下スワイプ判定をロックする。スライダーつまみのヒット領域は `44×44px` とする。
3. **12ヶ月季節リング（ポップオーバー方式）**：
   - 右上の `[ 7月・夏 ▾ ]` ピルをタップすると、直径 `220px` の半透明SVGリング＋`[▶ 再生]` ボタンがポップオーバー展開。リング外タップで閉じる。
4. **地点詳細インスペクタ（タップ＆ピン留め方式）**：
   - 地名編集モード OFF 時の単タップ（非ドラッグ）でピンを立て、ボトムシート直上に1〜2行のコンパクトサマリー（標高/水深・地形特記・選択月気温 ＋ `[詳細 ▴]` `[×]`）を表示。`[詳細 ▴]` タップで 12ヶ月雨温図・土壌/PFTバー・水文メトリクスを閲覧可能。
   - 地名編集モード ON 時は画面上部に鮮やかなシアン色の **`地名編集モード中 [完了]`** バナーを常時表示する。

---

# 3. 完了条件・検証チェックリスト

実装完了後、以下をすべて満たすことを確認してからコミット・マージ・プッシュを行うこと。

1. **ドキュメント移行**：
   - `games/graphics_lab/SIMULATION_RULES_v1.md` がアーカイブ警告バナー付きで保存され、`games/graphics_lab/SIMULATION_SPEC_V2.md` が正本仕様書（V1参照禁止ルール込）として追加されていること。
2. **物理・描画（Layer 0〜6）**：
   - 河川が海上へ突き抜けず、`z_topo` と `z_water` の整合によってエスチュアリー・デルタ・網状流路・実寸川幅（ズーム時拡大維持）が自然に描画されること。
   - 高地の湖が海抜 $0\text{ m}$ に落ち込まず、`z_lake` の標高と水深が航空写真・3Dヘックス・標高オーバーレイ・詳細インスペクタすべてで一致すること。
   - 航空写真が代表バイオームの塗り分けではなく、土壌4組成・6種 PFT（距離エコトーン＋マルチスケール疎林ノイズ）・風成積雪 SWE（風上増・稜線ウインドスカー・吹きだまり）から自然に合成されていること。
   - 順圧流線関数 $\Psi$ による非発散海流・前月季節風エクマン湧昇・大陸スケールでの複数気候帯切替が破綻なく動作すること。
3. **UI・レスポンシブ**：
   - PC（`>= 1024px`）・タブレット・スマホ（`< 768px`、横画面フォールバック含む）でレイアウト崩れがなく、ベース面（8種）とベクター（6種）の自由な組み合わせ、クリック／タップによる12ヶ月雨温図インスペクタ、季節自動再生、任意シード入力がすべてエラーなく動作すること。
   - `02 2D風景` および共通ナビゲーションが影響を受けず正常に動作すること。
4. **Git 運用・公開報告**：
   - `CLAUDE.md` のルールに従い、作業ブランチでコミット後、`main` にマージ＆プッシュし、公開 URL を報告すること。
