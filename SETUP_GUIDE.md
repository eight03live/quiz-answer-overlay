# 📝 クイズ解答・採点システム 構築＆配信ガイド

完全無料（Firebase 無料枠 ＋ GitHub Pages / Cloudflare Pages）で動かせる、1〜6人向けのリアルタイム解答・採点・OBS透過オーバーレイシステムです。

---

## ファイル構成

| ファイル | 役割 |
|---|---|
| `config.js` | **Firebase設定＆運営パスワード（ここだけ書き換えます）** |
| `firebase.json` | Firebase Hosting 公開用の設定ファイル（編集不要） |
| `sync.js` | Firebase Realtime Database との同期エンジン |
| `launcher.html` | 運営用の入口（ルームID設定・各画面のURL発行ランチャー） |
| `index.html` | ルートページ（視聴者専用 `viewer.html` へ自動転送） |
| `player.html` | 参加者用画面（パスコード必須・自由記述） |
| `viewer.html` | 視聴者専用画面（匿名で配信右下へ表示＋手元で自己採点） |
| `admin.html` | 採点者（司会）用画面（運営パスワード保護・採点・ランキング） |
| `obs.html` | OBSブラウザソース用の透過オーバーレイ画面 |

---

## STEP 1：Firebase Realtime Database を作る（完全無料・約5分）

クレジットカード登録不要の **Sparkプラン（無料）** で動作します。

1. [Firebase Console](https://console.firebase.google.com/) にGoogleアカウントでログインします。
2. **「プロジェクトを作成」** をクリックし、好きな名前（例：`my-quiz-answer`）を入力して作成します。
   - ※「Google アナリティクス」は **OFF** でOKです。
3. 左メニューの **「プロダクトのカテゴリ」→「Database と Storage」→「Realtime Database」**（NoSQL配下）を開き、**「データベースを作成」** をクリックします。
   - ロケーション：日本に近い **`シンガポール (asia-southeast1)`** がおすすめです。
   - セキュリティルール：**「テストモードで開始」** を選んで「有効にする」を押します。
4. 作成後、上部の **「ルール」** タブを開き、使用するルームID（例：`sheep2027`）のみ許可＆文字数制限をつけた以下へ書き換えて **「公開」** します：
   ```json
   {
     "rules": {
       "rooms": {
         "sheep2027": {
           ".read": true,
           ".write": true,
           "players": {
             "$uid": {
               ".validate": "newData.child('name').val().length <= 20 && newData.child('answer').val().length <= 100"
             }
           },
           "viewerFeed": {
             "$vid": {
               ".validate": "newData.child('text').val().length <= 80"
             }
           }
         }
       }
     }
   }
   ```
   > ※Sparkプラン（無料・クレカ未登録）のため、万一大量アクセスがあっても**課金されることはありません**。
   > ※配信が終わったら `".write": false` に戻して「公開」しておくと完全にロックでき、不要なルームやデータは **「データ」タブ** のゴミ箱ボタンから削除できます。
5. 左メニューの歯車アイコン **「設定」→「全般」** を開き、下へスクロールして **「マイアプリ」**（「プロジェクトにはアプリがありません」）にある **`</>`（ウェブ）** アイコンをクリックします。
6. 任意のアプリニックネーム（例：`quiz-web`）を入力し、**「このアプリの Firebase Hosting も設定します。」にチェックを入れて（ONにして）** **「アプリを登録」** を押します。
7. このフォルダ内の **`config.example.js`** をコピーして **`config.js`** にリネームし、`ADMIN_PASSWORD` を好きな文字列に変えたうえで、表示された `firebaseConfig` の中身を貼り付けて保存します：
   ```js
   window.FIREBASE_CONFIG = {
     apiKey: "AIzaSy...",
     authDomain: "xxxx.firebaseapp.com",
     databaseURL: "https://xxxx-default-rtdb.asia-southeast1.firebasedatabase.app",
     projectId: "xxxx",
     storageBucket: "xxxx.appspot.com",
     messagingSenderId: "1234567890",
     appId: "1:1234567890:web:abcdef..."
   };
   ```
   > **重要**：`databaseURL` が含まれていることを必ず確認してください（表示されていない場合は、Realtime Database画面の上部にある `https://〜.firebasedatabase.app` のURLを手動で貼ります）。

---

## STEP 2：Firebase Hosting で無料公開する（約2分）

`firebase.json` を同梱してあるため、面倒な初期設定コマンド（`firebase init`）は不要で、以下のコマンドだけで即公開できます。

> ※事前に [Node.js](https://nodejs.org/)（LTS版）がPCにインストールされている必要があります。

1. ターミナル（PowerShell など）で `answer_system` フォルダに移動します：
   ```powershell
   cd answer_system
   ```
2. Firebase CLI をインストールします（初回のみ）：
   ```powershell
   npm install -g firebase-tools
   ```
3. Firebase にログインします（初回のみ・ブラウザが開くのでGoogleアカウントで許可）：
   ```powershell
   firebase login
   ```
4. 公開（デプロイ）を実行します（`自分のプロジェクトID` は `config.js` の `projectId` に置き換えてください）：
   ```powershell
   firebase deploy --only hosting --project 自分のプロジェクトID
   ```
5. 完了すると **`Hosting URL: https://自分のプロジェクトID.web.app`** が表示されます！これで公開完了です🎉
   - 今後HTMLや `config.js` を修正したときは、手順4のコマンドをもう一度打つだけで即反映されます。

---

## STEP 3：OBS Studio への組み込み方

1. 公開した `index.html` を開き、好きな **ルームID**（例：`sheep2027`）を入力します。
2. **「📺 OBSオーバーレイ（下部横並び）」** の **「URLコピー」** を押します。
   - 下部横並び：`obs.html?room=sheep2027&layout=bottom`
   - 2×3グリッド：`obs.html?room=sheep2027&layout=grid`
3. OBS Studio でソースの **「＋」→「ブラウザ」** を追加します。
4. 以下を設定してOKを押します：
   - **URL**：コピーしたOBS用URLを貼り付け
   - **幅**：`1920`
   - **高さ**：`1080`
   - ※背景は最初から **完全透過** になっているため、カスタムCSSは不要です！

---

## STEP 4：配信当日の操作の流れ

1. **採点者（司会）** が `admin.html?room=sheep2027` を開きます。
   - 右上の **「🔗 参加者URLコピー」** でURLをコピーし、Discord等で参加者に配ります。
   - **OBS表示モード** を選択します（初期設定は **`⚡ 打ち込み次第すぐ表示`**。一斉オープンにしたいときは **`🃏 一斉オープン（伏せ）`** にいつでも切替可能）。
   - **正解の加算点**（例：`1` pt）を設定します。
2. **参加者** が `player.html?room=sheep2027` を開き、表示名を入れて入室します。
   - 回答を自由記述して送信すると、即座に採点者画面とOBSに反映されます！
3. **採点**
   - 採点者画面で各参加者の **`⭕ 正解 (+1)`** / **`❌ 不正解`** をクリックします（`+1` / `-1` で部分点や微調整も可能）。
   - OBS上で参加者のカードが光り、得点がリアルタイムに増えます。
4. **次の問題へ**
   - **`🧹 回答クリア（次の問題へ）`** を押すと、得点は残したまま全員の回答と○×だけリセットされます。

---

## 💡 Firebase設定前にローカルで動作テストする方法

`config.js` が空のままでも、同じPCの複数タブ間で動く「お試しモード」を内蔵しています。
このフォルダで以下を実行してブラウザで開くと、すぐ動作を確認できます：

```powershell
python -m http.server 8080
```

ブラウザで `http://localhost:8080/` を開き、採点者・参加者・OBSの3画面を並べてテストしてみてください！
