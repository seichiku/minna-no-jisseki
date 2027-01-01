// ============================================================
// 設定ファイル — ここを編集してください
// ============================================================

const CONFIG = {
  // Google OAuth Client ID（ID確認＝Sign in with Google 専用に使用）
  // ※ 機密スコープ（spreadsheets）は要求しないため「このアプリはGoogleで
  //    確認されていません」警告は表示されない。
  GOOGLE_CLIENT_ID: '248673786507-mdqci7it6nokcerj001k226k6fungjeu.apps.googleusercontent.com',

  // Apps Script ウェブアプリのURL（データ中継API）
  // apps-script/Code.gs をデプロイして得た /exec URL を貼る。
  // 全シートの読み取りはこのサーバー側で行い、ブラウザには spreadsheets 権限を
  // 一切要求しない（＝未確認アプリ警告を回避）。各シートのスタッフ個別共有も不要。
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbyTUM0MIjYag0sm67laJYlcy-gqhUCK2lRMzjEPQaj61vYEFUECIzn7nidMXK4c5WO5/exec',

  // ログインを許可するドメイン（空配列 [] なら全Googleアカウント許可）
  // ※ 正式な判定は Apps Script 側でも行う（クライアント側は早期チェック用）。
  ALLOWED_DOMAINS: ['seichiku.org'],

  // ドメイン外でも許可する個人アドレス（名指しホワイトリスト 2026-08-27）
  // スマホの個人Gmailのまま閲覧できるようにする。Code.gs 側の ALLOWED_EMAILS と揃えること。
  ALLOWED_EMAILS: [
    'lsdcompany0130@gmail.com',   // 竹中
    '0919u.yuji0919@gmail.com',   // 植田
    'u.snooow1@gmail.com',        // 白田
    'my.b.naaaao@gmail.com',      // 有山
    'y41891189@gmail.com',        // 篠田
    'nightmare8121@gmail.com',    // 中谷
    'jun.ishi0615@gmail.com',     // 石本
    '1005revo@gmail.com'          // 加藤
  ],

  // 日報データベース スプレッドシートID
  SPREADSHEET_ID: '1VtEYc26jifylOmEewOQSalzPNwT0MDXx9hupQiTLDo4',

  // シート名とデータ範囲
  SHEETS: {
    // 日報フォーム回答（症例実績・喜びの声）
    // 1日に最大3患者の記録を持つ構造
    DAILY_REPORT: {
      name: 'フォームの回答 2',
      range: 'A:X',
      columns: {
        timestamp: 0,        // タイムスタンプ
        date: 1,             // 本日の日付
        staffName: 2,        // 氏名
        clinic: 3,           // 所属院
        role: 4,             // 役割
        // 患者①
        p1Name: 5,
        p1Treatment: 6,
        p1Reaction: 7,
        p1Hypothesis: 8,
        p1NextNote: 9,
        // 患者②
        p2Name: 10,
        p2Treatment: 11,
        p2Reaction: 12,
        p2Hypothesis: 13,
        p2NextNote: 14,
        // 患者③
        p3Name: 15,
        p3Treatment: 16,
        p3Reaction: 17,
        p3Hypothesis: 18,
        p3NextNote: 19,
        // サマリ
        closingCount: 20,    // 次回予約クロージング数
        symptomCategory: 21, // 症状カテゴリ
        joyVoice: 22,        // 患者さまの喜びの声
        // 深掘り対象マーカー（2026-06-01 追加）
        deepDiveMark: 23,    // 「患者①」「患者②」「患者③」のチェックボックス、カンマ区切り
      }
    },
    // サンクススコアリング
    THANKS: {
      name: 'フォームの回答 1',
      range: 'A:E',
      columns: {
        timestamp: 0,    // タイムスタンプ
        from: 1,         // 送信者（あなた）
        to: 2,           // 受取人
        points: 3,       // 送るポイント（pt）
        message: 4,      // 称賛のエピソード
      }
    },
    // 月間深掘り3名（プライムタスクフォームの回答から、月初/変更時のみ）
    // 2026-06-01 フォーム連携で「フォームの回答 3」シート自動作成済み
    DEEP_DIVE: {
      name: 'フォームの回答 3',
      range: 'A:AB',
      columns: {
        timestamp: 0,        // タイムスタンプ
        date: 1,             // 本日の日付
        staffName: 2,        // 氏名
        clinic: 3,           // 所属院
        // 患者①〜③（F〜T = 5〜19）は症例ストーリー用、深掘り判定には未使用
        deepDive1: 20,       // 今月の深掘り患者① 氏名／イニシャル
        deepDive2: 21,       // 今月の深掘り患者② 氏名／イニシャル
        deepDive3: 22,       // 今月の深掘り患者③ 氏名／イニシャル
      }
    }
  },

  // 院名のリスト
  CLINICS: ['東砂院', '南砂院', '塩浜院'],

  // ============================================================
  // チーム実績ダッシュボード（サブスク導線・チームファースト）
  // ストックは会員名簿/回数券台帳サマリーからライブ取得（同一OAuth・要seichiku.org共有）
  // 院予算/個人余剰は7月日計表稼働後に分析シートから充填（現状は器）
  // ============================================================
  KPI: {
    ANALYSIS_ID: '1mIGrmd9S6QrOZz8t5Ntqm9Tqs37JWW_aVVb54AZjh94', // 分析シート
    MEMBER_ID:   '1GF75uOiAM363___Nf13rkQYTs4vPsEXyr1zt4E1uTUk', // 会員名簿(サブスク)
    KAISU_ID:    '1TZjeowvbF6fqPA2BmE-ryxk360v3E-ZkSgBbknMCMc4', // 回数券残高台帳
    MEMBER_SHEET: 'サマリー',
    KAISU_SHEET:  'サマリー',
    ANALYSIS_TAB: '分析',          // 院予算ブロック(達成度/信号)をライブ取得
    FLOW_TAB:     'フロー（3院）',   // 予約率(既存/新患/再診)をライブ取得
    PERSONAL_TAB: '個人ランキング',  // 個人ランキング(順位/施術者/院/売上/達成/目的休暇/稼働率/人時)
    GMQF_TAB:     'G=MQ-F',          // 個人利益（G=MQ-F）ランキングの表示元＝分析シート「G=MQ-F」タブ（構築GASが毎時更新 2026-11-20）
    GMQF_GOAL:    200000,            // 個人利益の目標 20万円
    GMQF_HIDE:    ['河内', '栗田'],   // 個人利益ランキングに出さない人（売上がまだほぼ無い人に固定費100万円を丸ごと引くと大きな赤字に見えるため。載せる時はここから外す）
    KC_TAB:       '行動チェック',    // 個人ランキング（次の予約✔・3ステップ✔・1日の来院数）と各院ページ「月1回の方への連絡」の表示元＝分析シート「行動チェック」タブ（構築GAS kc_write_ が毎時更新 2026-12-04）
    KAHANKI_TAB:  '上半期',          // 上半期タブの表示元＝分析シート「上半期」タブ（構築GAS kh_build_ が毎時更新。2027-01-01 竹中指示で下半期から入れ替え）
    FUNNEL_TAB:   '提案ファネル',    // 提案→実行→成約の施術者別ファネル（個人ランキングタブの表示元 2026-10-08。PERSONAL_TAB は各院の個人カード用に継続）
    DAILY_TAB:    '日次達成',        // 院別・毎日の予算達成(日割予算/診療日数/直近/1〜31日)
    TACTICS_TAB:  '戦術（先行指標）',  // 分析シートの月次集計（旧戦術ダッシュボード由来・2026-09-09廃止後は更新されない。戦術記録が読めない時の最終フォールバックのみ）
    // サブスクは目標表示を廃止し、現在の契約数のみ表示（2026-11-05 竹中指示）。旧 SUB_GOAL:90 / SUB_TARGETS は撤去。
    // 鍼灸保険 受診者数（当月実人数・柔整鍼灸の併用込み）の12月末目標（2026-11-05 竹中指示・11/4全体MTG「鍼灸保険の母数」）
    //   現状＝10月確定の実人数、goal＝12月末の母数。差分（増やす人数）は goal−base で算出
    ACU_GOAL: {
      label: '12月末',
      base_label: '10月確定',
      clinics: {
        '南砂': { base: 69, goal: 88 },   // +19
        '塩浜': { base: 24, goal: 51 },   // +27
        '東砂': { base: 36, goal: 45 },   // +9
      },                                  // 3院: 129 → 184（+55）
    },
    ORDER_GOAL: 6,     // オーダー回数券 6名/施術者
    CLINICS: ['南砂', '塩浜', '東砂'],
    // ストック（オーダー/オプチケ）の施術者リスト＝台帳サマリーの成約施術者と一致させる
    // 2026-08-21: 篠田・中谷が抜けていたのを修正（有山=管理部は成約対象外のため除外）
    // 2026-08-22: 竹中さんをストックからも非表示（本人指示）
    STAFF: ['石本', '加藤', '白田', '植田', '篠田', '中谷'],
    HIDE_STAFF: ['竹中'],   // LPに表示しない施術者（個人ランキング・各院の個人カード。2026-08-21 竹中さん指示）
    // 離反率の目標（2026-10-29 竹中指示: 11%以下＝月次リピート率89%）。定義=1ヶ月離反数÷先月全患者数（構築GAS RIHAN_TARGET と揃える）
    RIHAN_TARGET_PCT: 11,
    // 損益分岐ライン（2026-09-17 竹中指示: 3店舗合計 688万円/月）。ペースチャートに赤の点線で表示
    // 院別は CLINICS に金額(円)を入れれば固定値。null なら TOTAL を各院の月予算比で按分して表示（「按分」と注記）
    BREAK_EVEN: {
      TOTAL: 6880000,
      CLINICS: { '南砂': null, '塩浜': null, '東砂': null },
    },
    // 個人の日次2指標（各院ページ上部 2026-09-30）。元データ＝分析シート「個人日次」タブ（構築GASが毎時集計）
    PD_TAB: '個人日次',
    PD_GOAL: { rate: 80, unit: 2000 },   // 目安：稼働率80%・コマ単価¥2,000
    // 3院どのページでも常に行を出す施術者（2026-11-02 竹中指示: 白田＝南砂所属・塩浜/東砂はヘルプ）。
    // その院に記録が無い日は、勤務した院の数字を出して院名を添える。どこにも記録が無い日は「この日の記録なし」。
    PD_ALWAYS: ['白田'],
    // トライアル枠（2026-11-02 竹中指示）: 施術者1人 月8件＝サブスク無料3＋鍼灸保険無料5。オーダー体験(4,400円)は枠外。
    // 元データ＝分析シート「提案ファネル」タブ末尾の「トライアル枠（実行日ベース・施術者別）」ブロック（構築GAS tq_write_ が毎時書く）
    TRIAL_QUOTA: { total: 8, sub: 3, acu: 5 },
  },

  // ============================================================
  // 行動の入口と件数の記録（2026-08-27 ループ連動 → 2026-09-14 入力先を各自の育成シートへ → 2026-09-30 朝夜フォームに整合）
  // 実行＝各自の育成シート「戦術記録」タブ（1行=1アクション・種別プルダウン）。
  //   中継APIが全員分を統合し、互換キー "TAC_ID|行動ログ" で返す（旧戦術ダッシュボードは2026-09-09廃止）。
  // 朝＝朝の仕込みフォーム（今日試すこと）、夜＝日報フォーム（施術スタッフ・結果と次の修正）、技術の返答＝育成シート。
  // 2026-10-01の設問改定で朝の件数宣言（転換数・ロープレ・鍛錬）が無くなったため、「宣言 vs 実行」の表示は外した。
  // 戦術記録の件数は「詳細」に表示する（日報の実行チェックを件数の正本として使わない）。
  // ============================================================
  ACTIONS: {
    TAC_ID: '1Xwdlni7dCWkeFGu5NSvuwzTxMbCni5aR7Pdqm_zhFg8',  // 互換キー用（旧戦術ダッシュボードのID。中継APIはこのキーで育成シート統合を返す）
    LOG_SHEET: '行動ログ',
    PLAN_SHEET: '行動計画',   // 各自の育成シート「N月 行動計画」の統合（中継APIのキー "TAC_ID|行動計画"。各院ページ「件数の記録」2026-11-12）
    LOG_COL: { date: 0, clinic: 1, staff: 2, kind: 3, count: 4, cat: 6 },  // 中継APIが統合済み（0行目=出どころ、1行目=見出し）
    SOURCE_LABEL: '育成シート「戦術記録」',
    // 各自の育成シート（宣言vs実行の表から本人のシートへ飛ぶ）。中継API Code.gs の IKUSEI と揃える
    IKUSEI_URLS: {
      '石本': 'https://docs.google.com/spreadsheets/d/1fNq7CWb4LLj7n1N5xJYVeMPXX_WI2QoFVdAvaiI7KUI/edit',
      '加藤': 'https://docs.google.com/spreadsheets/d/1bdaM928jB-tuVmQ07Nfimzb98vHdhV0-ORhvOu1Zwkg/edit',
      '白田': 'https://docs.google.com/spreadsheets/d/1W5ET1R8S_VB1U61vNODU6_zeo57N2Po5YqcofsdJXFA/edit',
      '篠田': 'https://docs.google.com/spreadsheets/d/1CWlIugWp_F3H26VW7d0nbU9YsYbWr3gDOm18lxbvTIQ/edit',
      '中谷': 'https://docs.google.com/spreadsheets/d/1tT5A-PzTK6JN2QKtcQ3et3RJo7egcWDQdY3T_Wm7w6U/edit',
      '植田': 'https://docs.google.com/spreadsheets/d/1iRuROCZGWed0uWrDK6KDVpnn28qACS8FuUBbJxmWt8Y/edit',
      '河内': 'https://docs.google.com/spreadsheets/d/1t-8i3kOSjjS1tTtzRM_r_mHCHrWOZHIDtmqj8R4QSE4/edit',
      '田村': 'https://docs.google.com/spreadsheets/d/1Fgx8btAiWCoOpFsO7AmHpWdqbmXao-HxOiTvrBgPp64/edit',
      '栗田': 'https://docs.google.com/spreadsheets/d/1_74VwPTjpctG1AxWLBegq0Rp5xAbjcghOixHMHZvJdc/edit',
    },
    FORM_URL: 'https://docs.google.com/forms/d/e/1FAIpQLScNDzV3os7TQpv2ynbrQQuHZZZLerm3RF6ykZpuELBU4FstWQ/viewform',   // 朝の仕込み（朝・全役割）
    NIPPO_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSd19MykGfDRz6PpeqhjXEQGglWvaP4rJfDUBeAjvljNS1Gfjw/viewform',  // 日報｜施術スタッフ（夜・2026-09-30新設）
    LOG_URL: 'https://drive.google.com/drive/folders/1jzv1C26dVzRh_caepmG4kDEJ6If4OgQE',  // 育成シートの親フォルダ（新人育成（Practice））。本人リンクは IKUSEI_URLS
    GOAL_TENKAN: 300,   // 転換提案 全社/月（戦術タブF列が取れない時のフォールバック）
    // 1人あたり月目標（2026-08-27 竹中決定。スタッフは月8休み＝出勤22日）
    GOALS_PP: {
      tenkan: 50,   // 転換提案（オプション＋オーダー＋サブスク）
      line: 50,     // 公式LINE発信
      rope: 22,     // ロープレ＝出勤日数
      tanren: 22,   // 鍛錬＝出勤日数
    },
  },

  // 院テーマ（2026-08-27 竹中指示）。2026-09-30: 客単価¥5,000の表示は削除。塩浜の通院頻度（月4回）だけ詳細に残す
  FOCUS: {
    FREQ_GOAL: 4,
  },

  // ============================================================
  // 口コミ回収（チーム実績・先行指標：週次効果測定ダッシュボードのGBPタブから）
  // 当月件数＝最新週の「クチコミ累計」−「当月に1日もかからない最後の週」の累計。毎週水曜8時の週次GASが更新
  // （週ラベル=月曜日付。2026-09-14: 旧ロジックは週ラベルの月で判定していたため毎月前半が「集計待ち」になっていた）。
  // ============================================================
  KUCHIKOMI: {
    ID: '1NiYQORX9I7imdlt-ycY6_Ry0CqYl0Y0W6gwS0mFqfvM',  // 週次効果測定ダッシュボード
    SHEET: 'GBP(3店舗)',
    GOAL: 3,   // 毎月3件/店舗
  },

  // ============================================================
  // 離客フォローリスト（各院ページ：顧客マスタの最終来院日から算出）
  // 1ヶ月離客=最終来院から30〜59日／2ヶ月離客=60〜89日ぶりに来院が途切れた方。
  // 氏名(B)・院(E)・最終来院日(K)を使用。中継API(SHEET_SPECS)に顧客マスタを追加済み。
  // ※最終来院日は2026年7月の日計表稼働後に蓄積→リストが揃うのは8〜9月以降。
  // ============================================================
  RIHAN: {
    MASTER_ID:    '17vs50q2yaxK1NmuHaUgczXS8WMJQH38SSI65yhw3YaQ', // 顧客マスタ
    MASTER_SHEET: '顧客マスタ',
    COL: { name: 1, clinic: 4, lastVisit: 10 }, // B=氏名 / E=院 / K=最終来院日
    M1_MIN: 30, M1_MAX: 59,  // 1ヶ月離客（区間）
    M2_MIN: 60, M2_MAX: 89,  // 2ヶ月離客（区間）
    // 「先月来院・今月まだ」名簿（2026-11-04 竹中指示）＝構築GAS rihanCounts_ が毎時書く分析シートの非表示タブ。
    // 中継APIが当月の「YYYY-MM|院|離客1」列だけ返す（1行目=キー・2行目以降=氏名・空白除去済み）。
    // 1ヶ月離反数（先月来院・今月未来院）と同じ名簿なので、来院すると毎時の更新で消える。
    MEIBO_ID:     '1mIGrmd9S6QrOZz8t5Ntqm9Tqs37JWW_aVVb54AZjh94', // 分析シート
    MEIBO_SHEET:  'モニタ_患者名簿',
    MEIBO_KEY:    '離客1',
  },
};
