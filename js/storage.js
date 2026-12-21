// localStorage および Supabase とのデータ連携を管理するモジュール

const STORAGE_KEY = 'kakei_records';
const SETTINGS_KEY = 'kakei_settings';
const SPEECH_SETTINGS_KEY = 'kakei_speech_settings';

const DEFAULT_JOINT_SETTINGS = {
    accountName: '共同生活費口座',
    bankName: '住信SBIネット銀行',
    initialBalance: 150000,
    targetBudget: 200000,
    splitRule: 'ratio', // 'ratio' または 'fixed'
    myRatio: 50,
    partnerRatio: 50,
    myFixedAmount: 100000,
    partnerFixedAmount: 100000,
    lastSynced: null
};

const DEFAULT_SETTINGS = {
    theme: 'green', // 'green', 'blue', 'purple', 'mono'
    darkMode: false,
    fontSize: 'medium', // 'small', 'medium', 'large'
    features: {
        partTimeIncome: false,
        subscription: false,
        familyShare: false,
        fixedCost: false,
        pension: false,
        jointAccount: true // 共同口座連携（デフォルトON）
    },
    jointAccount: { ...DEFAULT_JOINT_SETTINGS }
};

const DEFAULT_SPEECH_SETTINGS = {
    voiceFeedbackEnabled: true,
    voiceRate: 1.0,
    autoSubmitOnVoice: false
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const Storage = {
    currentUser: null,
    cachedRecords: [],
    cachedSettings: null,
    cachedSpeechSettings: null,
    lastSyncedAt: null,

    /**
     * 現在のログインユーザーを設定（ログアウト時はキャッシュをリセット）
     */
    setCloudUser(user) {
        this.currentUser = user || null;
        if (!this.currentUser) {
            this.cachedRecords = [];
            this.cachedSettings = null;
            this.cachedSpeechSettings = null;
            this.lastSyncedAt = null;
        }
    },

    /**
     * クラウド保存が有効かどうか
     */
    isCloudActive() {
        return !!(this.currentUser && window.KakeiSupabase && window.KakeiSupabase.getClient());
    },

    /**
     * 新規レコード用ID生成（対応ブラウザではUUID v4）
     */
    generateId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        return 'rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
    },

    mergeSettings(raw) {
        const parsed = raw || {};
        return {
            ...DEFAULT_SETTINGS,
            ...parsed,
            features: { ...DEFAULT_SETTINGS.features, ...(parsed.features || {}) },
            jointAccount: { ...DEFAULT_JOINT_SETTINGS, ...(parsed.jointAccount || {}) }
        };
    },

    mergeSpeechSettings(raw) {
        return {
            ...DEFAULT_SPEECH_SETTINGS,
            ...(raw || {})
        };
    },

    toDbRecord(record, userId, clientIdOverride = null) {
        const row = {
            user_id: userId,
            client_id: clientIdOverride !== null ? clientIdOverride : (record.client_id || (!UUID_REGEX.test(String(record.id || '')) ? String(record.id || '') || null : null)),
            date: String(record.date || ''),
            type: String(record.type || '支出'),
            category: String(record.category || 'その他'),
            amount: Math.max(0, parseInt(record.amount, 10) || 0),
            memo: String(record.memo || ''),
            owner: String(record.owner || '自分'),
            account: record.account === 'joint' ? 'joint' : 'personal'
        };
        if (record.id && UUID_REGEX.test(String(record.id))) {
            row.id = record.id;
        }
        return row;
    },

    fromDbRecord(row) {
        return {
            id: row.id,
            client_id: row.client_id || null,
            date: row.date,
            type: row.type,
            category: row.category,
            amount: Number(row.amount) || 0,
            memo: row.memo || '',
            owner: row.owner || '自分',
            account: row.account === 'joint' ? 'joint' : 'personal'
        };
    },

    // ========================================================
    // 同期API（ゲストモードおよびキャッシュ参照用）
    // ========================================================

    loadRecords() {
        if (this.isCloudActive()) {
            return [...this.cachedRecords];
        }
        try {
            const data = localStorage.getItem(STORAGE_KEY);
            this.cachedRecords = data ? JSON.parse(data) : [];
            return [...this.cachedRecords];
        } catch (e) {
            console.error('データの読み込みに失敗しました:', e);
            this.cachedRecords = [];
            return [];
        }
    },

    saveRecords(records) {
        this.cachedRecords = Array.isArray(records) ? [...records] : [];
        if (this.isCloudActive()) {
            return true;
        }
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.cachedRecords));
            return true;
        } catch (e) {
            console.error('データの保存に失敗しました:', e);
            return false;
        }
    },

    loadSettings() {
        if (this.isCloudActive() && this.cachedSettings) {
            return JSON.parse(JSON.stringify(this.cachedSettings));
        }
        try {
            const data = localStorage.getItem(SETTINGS_KEY);
            const merged = data ? this.mergeSettings(JSON.parse(data)) : this.mergeSettings({});
            this.cachedSettings = merged;
            return JSON.parse(JSON.stringify(merged));
        } catch (e) {
            console.error('設定の読み込みに失敗しました:', e);
            return this.mergeSettings({});
        }
    },

    saveSettings(settings) {
        this.cachedSettings = this.mergeSettings(settings);
        if (this.isCloudActive()) {
            return true;
        }
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.cachedSettings));
            return true;
        } catch (e) {
            console.error('設定の保存に失敗しました:', e);
            return false;
        }
    },

    loadSpeechSettings() {
        if (this.isCloudActive() && this.cachedSpeechSettings) {
            return { ...this.cachedSpeechSettings };
        }
        try {
            const saved = localStorage.getItem(SPEECH_SETTINGS_KEY);
            const merged = saved ? this.mergeSpeechSettings(JSON.parse(saved)) : { ...DEFAULT_SPEECH_SETTINGS };
            this.cachedSpeechSettings = merged;
            return { ...merged };
        } catch (e) {
            console.warn('音声設定の読み込みに失敗しました:', e);
            return { ...DEFAULT_SPEECH_SETTINGS };
        }
    },

    saveSpeechSettings(speechSettings) {
        this.cachedSpeechSettings = this.mergeSpeechSettings(speechSettings);
        if (this.isCloudActive()) {
            return true;
        }
        try {
            localStorage.setItem(SPEECH_SETTINGS_KEY, JSON.stringify(this.cachedSpeechSettings));
            return true;
        } catch (e) {
            console.warn('音声設定の保存に失敗しました:', e);
            return false;
        }
    },

    // ========================================================
    // 非同期クラウドAPI（Supabase連携）
    // ========================================================

    async syncFromCloud() {
        if (!this.isCloudActive()) return false;
        await Promise.all([
            this.fetchRecordsAsync(),
            this.fetchSettingsAsync()
        ]);
        this.lastSyncedAt = new Date();
        return true;
    },

    async fetchRecordsAsync() {
        if (!this.isCloudActive()) {
            return this.loadRecords();
        }
        const client = window.KakeiSupabase.getClient();
        const userId = this.currentUser.id;
        const pageSize = 1000;
        let from = 0;
        const allRows = [];

        while (true) {
            const { data, error } = await client
                .from('records')
                .select('*')
                .eq('user_id', userId)
                .order('date', { ascending: false })
                .order('created_at', { ascending: false })
                .range(from, from + pageSize - 1);

            if (error) throw error;
            if (!data || data.length === 0) break;

            allRows.push(...data.map(row => this.fromDbRecord(row)));
            if (data.length < pageSize) break;
            from += pageSize;
        }

        this.cachedRecords = allRows;
        return [...this.cachedRecords];
    },

    async addRecordAsync(record) {
        const prepared = {
            ...record,
            id: record.id || this.generateId()
        };

        if (!this.isCloudActive()) {
            const current = this.loadRecords();
            current.push(prepared);
            this.saveRecords(current);
            return prepared;
        }

        const client = window.KakeiSupabase.getClient();
        const payload = this.toDbRecord(prepared, this.currentUser.id);
        const { data, error } = await client
            .from('records')
            .insert(payload)
            .select('*')
            .single();

        if (error) throw error;

        const saved = this.fromDbRecord(data);
        this.cachedRecords = [saved, ...this.cachedRecords];
        this.lastSyncedAt = new Date();
        return saved;
    },

    async addRecordsBulkAsync(records) {
        if (!Array.isArray(records) || records.length === 0) return [];

        const preparedList = records.map(r => ({
            ...r,
            id: r.id || this.generateId()
        }));

        if (!this.isCloudActive()) {
            const current = this.loadRecords();
            current.push(...preparedList);
            this.saveRecords(current);
            return preparedList;
        }

        const client = window.KakeiSupabase.getClient();
        const userId = this.currentUser.id;
        const chunkSize = 500;
        const insertedAll = [];

        for (let i = 0; i < preparedList.length; i += chunkSize) {
            const chunk = preparedList.slice(i, i + chunkSize).map(r => this.toDbRecord(r, userId));
            const { data, error } = await client
                .from('records')
                .insert(chunk)
                .select('*');

            if (error) throw error;
            if (data) {
                insertedAll.push(...data.map(row => this.fromDbRecord(row)));
            }
        }

        this.cachedRecords = [...insertedAll, ...this.cachedRecords];
        this.lastSyncedAt = new Date();
        return insertedAll;
    },

    async updateRecordAsync(record) {
        if (!this.isCloudActive()) {
            const current = this.loadRecords();
            const idx = current.findIndex(r => r.id === record.id);
            if (idx !== -1) {
                current[idx] = { ...current[idx], ...record };
                this.saveRecords(current);
                return current[idx];
            }
            return record;
        }

        const client = window.KakeiSupabase.getClient();
        const { data, error } = await client
            .from('records')
            .update({
                date: String(record.date || ''),
                type: String(record.type || '支出'),
                category: String(record.category || 'その他'),
                amount: Math.max(0, parseInt(record.amount, 10) || 0),
                memo: String(record.memo || ''),
                owner: String(record.owner || '自分'),
                account: record.account === 'joint' ? 'joint' : 'personal'
            })
            .eq('id', record.id)
            .eq('user_id', this.currentUser.id)
            .select('*')
            .single();

        if (error) throw error;

        const updated = this.fromDbRecord(data);
        const idx = this.cachedRecords.findIndex(r => r.id === updated.id);
        if (idx !== -1) {
            this.cachedRecords[idx] = updated;
        }
        this.lastSyncedAt = new Date();
        return updated;
    },

    async deleteRecordAsync(id) {
        if (!this.isCloudActive()) {
            const filtered = this.loadRecords().filter(r => r.id !== id);
            this.saveRecords(filtered);
            return true;
        }

        const client = window.KakeiSupabase.getClient();
        const { error } = await client
            .from('records')
            .delete()
            .eq('id', id)
            .eq('user_id', this.currentUser.id);

        if (error) throw error;

        this.cachedRecords = this.cachedRecords.filter(r => r.id !== id);
        this.lastSyncedAt = new Date();
        return true;
    },

    async fetchSettingsAsync() {
        if (!this.isCloudActive()) {
            return {
                settings: this.loadSettings(),
                speechSettings: this.loadSpeechSettings()
            };
        }

        const client = window.KakeiSupabase.getClient();
        const { data, error } = await client
            .from('user_settings')
            .select('settings, speech_settings')
            .eq('user_id', this.currentUser.id)
            .maybeSingle();

        if (error) throw error;

        this.cachedSettings = this.mergeSettings(data?.settings || {});
        this.cachedSpeechSettings = this.mergeSpeechSettings(data?.speech_settings || {});

        return {
            settings: JSON.parse(JSON.stringify(this.cachedSettings)),
            speechSettings: { ...this.cachedSpeechSettings }
        };
    },

    async saveSettingsAsync(settings, speechSettings = null) {
        if (settings) {
            this.cachedSettings = this.mergeSettings(settings);
        } else if (!this.cachedSettings) {
            this.cachedSettings = this.mergeSettings({});
        }

        if (speechSettings) {
            this.cachedSpeechSettings = this.mergeSpeechSettings(speechSettings);
        } else if (!this.cachedSpeechSettings) {
            this.cachedSpeechSettings = this.loadSpeechSettings();
        }

        if (!this.isCloudActive()) {
            this.saveSettings(this.cachedSettings);
            this.saveSpeechSettings(this.cachedSpeechSettings);
            return true;
        }

        const client = window.KakeiSupabase.getClient();
        const { error } = await client
            .from('user_settings')
            .upsert({
                user_id: this.currentUser.id,
                settings: this.cachedSettings,
                speech_settings: this.cachedSpeechSettings
            }, { onConflict: 'user_id' });

        if (error) throw error;
        this.lastSyncedAt = new Date();
        return true;
    },

    async replaceAllBackupAsync(settings, speechSettings, records) {
        const mergedSettings = this.mergeSettings(settings || {});
        const mergedSpeech = this.mergeSpeechSettings(speechSettings || this.cachedSpeechSettings || {});
        const normalizedRecords = Array.isArray(records) ? records : [];

        if (!this.isCloudActive()) {
            this.saveSettings(mergedSettings);
            if (speechSettings) {
                this.saveSpeechSettings(mergedSpeech);
            }
            this.saveRecords(normalizedRecords);
            return [...normalizedRecords];
        }

        const client = window.KakeiSupabase.getClient();
        const { error } = await client.rpc('replace_user_backup', {
            p_settings: mergedSettings,
            p_speech_settings: mergedSpeech,
            p_records: normalizedRecords
        });

        if (error) throw error;

        await this.syncFromCloud();
        return [...this.cachedRecords];
    },

    // ========================================================
    // 既存 localStorage データの検出とクラウド移行
    // ========================================================

    getLocalMigrationData() {
        let records = [];
        let settings = null;
        let speechSettings = null;

        try {
            const rawRecords = localStorage.getItem(STORAGE_KEY);
            if (rawRecords) {
                const parsed = JSON.parse(rawRecords);
                if (Array.isArray(parsed)) records = parsed;
            }
        } catch (e) {
            console.warn('移行対象レコードの読み取りに失敗しました:', e);
        }

        try {
            const rawSettings = localStorage.getItem(SETTINGS_KEY);
            if (rawSettings) {
                settings = this.mergeSettings(JSON.parse(rawSettings));
            }
        } catch (e) {
            console.warn('移行対象設定の読み取りに失敗しました:', e);
        }

        try {
            const rawSpeech = localStorage.getItem(SPEECH_SETTINGS_KEY);
            if (rawSpeech) {
                speechSettings = this.mergeSpeechSettings(JSON.parse(rawSpeech));
            }
        } catch (e) {
            console.warn('移行対象音声設定の読み取りに失敗しました:', e);
        }

        return {
            records,
            settings,
            speechSettings,
            hasRecords: records.length > 0,
            hasSettings: !!(settings || speechSettings),
            hasAny: records.length > 0 || !!settings || !!speechSettings
        };
    },

    async hasCloudRecordsAsync() {
        if (!this.isCloudActive()) return false;
        const client = window.KakeiSupabase.getClient();
        const { count, error } = await client
            .from('records')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', this.currentUser.id);

        if (error) throw error;
        return (count || 0) > 0;
    },

    async migrateLocalDataToCloudAsync() {
        if (!this.isCloudActive()) {
            throw new Error('ログイン状態が確認できませんでした。');
        }

        const localData = this.getLocalMigrationData();
        const client = window.KakeiSupabase.getClient();
        const userId = this.currentUser.id;

        if (localData.records.length > 0) {
            const chunkSize = 500;
            for (let i = 0; i < localData.records.length; i += chunkSize) {
                const chunk = localData.records.slice(i, i + chunkSize).map((r, idx) => {
                    const fallbackClientId = String(r.id || `legacy_${Date.now()}_${i + idx}`);
                    const row = this.toDbRecord(r, userId, fallbackClientId);
                    // client_id による重複防止のため新規UUIDはDB側または既存UUIDに委ねる
                    return row;
                });

                const { error } = await client
                    .from('records')
                    .upsert(chunk, { onConflict: 'user_id,client_id', ignoreDuplicates: true });

                if (error) throw error;
            }
        }

        // クラウド側設定が未作成の場合のみローカル設定を引き継ぐ
        if (localData.settings || localData.speechSettings) {
            const { data: existingSettings, error: settingsReadErr } = await client
                .from('user_settings')
                .select('user_id')
                .eq('user_id', userId)
                .maybeSingle();

            if (settingsReadErr) throw settingsReadErr;

            if (!existingSettings) {
                const { error: settingsWriteErr } = await client
                    .from('user_settings')
                    .insert({
                        user_id: userId,
                        settings: localData.settings || this.mergeSettings({}),
                        speech_settings: localData.speechSettings || { ...DEFAULT_SPEECH_SETTINGS }
                    });
                if (settingsWriteErr) throw settingsWriteErr;
            }
        }

        this.clearLocalGuestData();
        await this.syncFromCloud();
        return localData.records.length;
    },

    clearLocalGuestData() {
        try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem(SETTINGS_KEY);
            localStorage.removeItem(SPEECH_SETTINGS_KEY);
        } catch (e) {
            console.warn('ローカルデータのクリアに失敗しました:', e);
        }
    }
};

// グローバルスコープに公開
window.KakeiStorage = Storage;
