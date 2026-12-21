// Supabase クライアント初期化モジュール

const KakeiSupabase = {
    client: null,
    initError: null,

    /**
     * 設定を検証し、有効であれば Supabase クライアントを初期化する
     */
    init() {
        if (this.client) return this.client;

        const config = window.KAKEI_SUPABASE_CONFIG;
        if (!config || !config.url || !config.anonKey) {
            this.initError = 'Supabase接続設定（js/supabaseConfig.js）が見つかりません。';
            return null;
        }

        if (
            config.url.includes('YOUR_PROJECT_ID') ||
            config.anonKey.includes('YOUR_SUPABASE_ANON_KEY')
        ) {
            this.initError = 'js/supabaseConfig.js に Supabase の Project URL と anon key を設定してください。';
            return null;
        }

        if (!window.supabase || typeof window.supabase.createClient !== 'function') {
            this.initError = 'Supabase SDK の読み込みに失敗しました。インターネット接続をご確認ください。';
            return null;
        }

        try {
            this.client = window.supabase.createClient(config.url.trim(), config.anonKey.trim(), {
                auth: {
                    persistSession: true,
                    autoRefreshToken: true,
                    detectSessionInUrl: true
                }
            });
            this.initError = null;
            return this.client;
        } catch (err) {
            console.error('Supabase クライアントの初期化に失敗しました:', err);
            this.initError = 'Supabase クライアントの初期化に失敗しました。設定値を確認してください。';
            return null;
        }
    },

    /**
     * Supabase 接続が有効かどうかを返す
     */
    isConfigured() {
        return !!this.init();
    },

    /**
     * 初期化済みクライアントを取得する
     */
    getClient() {
        return this.init();
    }
};

window.KakeiSupabase = KakeiSupabase;
