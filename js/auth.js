// Supabase 認証・クラウド同期状態管理モジュール

const AuthManager = {
    user: null,
    mode: 'signin', // 'signin' | 'signup'
    isSyncing: false,
    lastFocusSyncAt: 0,
    listenerBound: false,
    migrationHandledForSession: false,
    handledUserId: null,
    postLoginPromise: null,

    /**
     * 初期化（セッション復元とUIバインド）
     */
    async init() {
        this.bindEvents();
        this.bindVisibilitySync();

        const client = window.KakeiSupabase ? window.KakeiSupabase.getClient() : null;
        if (!client) {
            this.updateAuthUI();
            return null;
        }

        try {
            const { data, error } = await client.auth.getSession();
            if (error) {
                console.warn('セッション取得エラー:', error.message);
            }
            this.user = data?.session?.user || null;
            if (window.KakeiStorage) {
                window.KakeiStorage.setCloudUser(this.user);
            }
        } catch (err) {
            console.error('認証初期化エラー:', err);
            this.user = null;
        }

        this.updateAuthUI();
        return this.user;
    },

    /**
     * Auth状態変更の監視を開始（main.js の初期描画後に呼ぶ）
     */
    bindAuthStateListener() {
        if (this.listenerBound) return;
        const client = window.KakeiSupabase ? window.KakeiSupabase.getClient() : null;
        if (!client) return;

        this.listenerBound = true;
        client.auth.onAuthStateChange(async (event, session) => {
            const nextUser = session?.user || null;

            if (event === 'INITIAL_SESSION') {
                return;
            }

            if (event === 'SIGNED_IN' && nextUser) {
                const isSameHandledUser = this.handledUserId === nextUser.id && this.migrationHandledForSession;
                this.user = nextUser;
                if (window.KakeiStorage) {
                    window.KakeiStorage.setCloudUser(nextUser);
                }

                if (!isSameHandledUser) {
                    await this.handlePostLoginFlow();
                } else {
                    this.updateAuthUI();
                }
            } else if (event === 'SIGNED_OUT') {
                this.user = null;
                this.migrationHandledForSession = false;
                this.handledUserId = null;
                this.postLoginPromise = null;
                if (window.KakeiStorage) {
                    window.KakeiStorage.setCloudUser(null);
                }
                this.refreshAllAppModules();
                this.updateAuthUI();
            } else if (event === 'TOKEN_REFRESHED' && nextUser) {
                this.user = nextUser;
                if (window.KakeiStorage) {
                    window.KakeiStorage.setCloudUser(nextUser);
                }
            }
        });
    },

    bindEvents() {
        const openAuthBtns = [
            document.getElementById('openAuthModalBtn'),
            document.getElementById('settingsOpenAuthBtn')
        ];
        openAuthBtns.forEach(btn => {
            if (btn) btn.addEventListener('click', () => this.openAuthModal('signin'));
        });

        const logoutBtns = [
            document.getElementById('headerLogoutBtn'),
            document.getElementById('settingsLogoutBtn')
        ];
        logoutBtns.forEach(btn => {
            if (btn) btn.addEventListener('click', () => this.handleSignOut());
        });

        const syncBtns = [
            document.getElementById('syncNowBtn'),
            document.getElementById('settingsSyncNowBtn')
        ];
        syncBtns.forEach(btn => {
            if (btn) btn.addEventListener('click', () => this.syncNow(true));
        });

        const settingsMigrateBtn = document.getElementById('settingsMigrateLocalBtn');
        if (settingsMigrateBtn) {
            settingsMigrateBtn.addEventListener('click', () => this.promptMigrationIfLocalExists(true));
        }

        // 認証モーダル制御
        const closeBtn = document.getElementById('closeAuthModalBtn');
        const cancelBtn = document.getElementById('cancelAuthModalBtn');
        if (closeBtn) closeBtn.addEventListener('click', () => this.closeAuthModal());
        if (cancelBtn) cancelBtn.addEventListener('click', () => this.closeAuthModal());

        window.addEventListener('click', (e) => {
            const authModal = document.getElementById('authModal');
            if (e.target === authModal) this.closeAuthModal();
            const migModal = document.getElementById('migrationModal');
            if (e.target === migModal) this.closeMigrationModal();
        });

        const tabSignIn = document.getElementById('authTabSignIn');
        const tabSignUp = document.getElementById('authTabSignUp');
        if (tabSignIn) tabSignIn.addEventListener('click', () => this.setAuthMode('signin'));
        if (tabSignUp) tabSignUp.addEventListener('click', () => this.setAuthMode('signup'));

        const authForm = document.getElementById('authForm');
        if (authForm) {
            authForm.addEventListener('submit', (e) => {
                e.preventDefault();
                if (this.mode === 'signin') {
                    this.handleSignIn();
                } else {
                    this.handleSignUp();
                }
            });
        }

        // 移行モーダル制御
        const closeMigBtn = document.getElementById('closeMigrationModalBtn');
        const skipMigBtn = document.getElementById('skipMigrationBtn');
        const confirmMigBtn = document.getElementById('confirmMigrationBtn');

        if (closeMigBtn) closeMigBtn.addEventListener('click', () => this.closeMigrationModal());
        if (skipMigBtn) skipMigBtn.addEventListener('click', () => this.skipMigrationAndLoadCloud());
        if (confirmMigBtn) confirmMigBtn.addEventListener('click', () => this.executeMigration());
    },

    bindVisibilitySync() {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.user) {
                const now = Date.now();
                if (now - this.lastFocusSyncAt > 10000) {
                    this.lastFocusSyncAt = now;
                    this.syncNow(false);
                }
            }
        });
    },

    setAuthMode(mode) {
        this.mode = mode === 'signup' ? 'signup' : 'signin';

        const tabSignIn = document.getElementById('authTabSignIn');
        const tabSignUp = document.getElementById('authTabSignUp');
        const confirmRow = document.getElementById('authPasswordConfirmRow');
        const submitBtn = document.getElementById('authSubmitBtn');
        const passwordInput = document.getElementById('authPassword');

        if (tabSignIn) tabSignIn.classList.toggle('active', this.mode === 'signin');
        if (tabSignUp) tabSignUp.classList.toggle('active', this.mode === 'signup');
        if (confirmRow) confirmRow.style.display = this.mode === 'signup' ? 'block' : 'none';
        if (submitBtn) submitBtn.textContent = this.mode === 'signin' ? 'ログインする' : 'アカウントを新規登録する';
        if (passwordInput) {
            passwordInput.setAttribute('autocomplete', this.mode === 'signin' ? 'current-password' : 'new-password');
        }

        this.clearAuthMessage();
    },

    openAuthModal(mode = 'signin') {
        this.setAuthMode(mode);

        const noticeEl = document.getElementById('authConfigNotice');
        const submitBtn = document.getElementById('authSubmitBtn');
        const isConfigured = window.KakeiSupabase && window.KakeiSupabase.isConfigured();

        if (noticeEl) {
            if (!isConfigured) {
                noticeEl.textContent = window.KakeiSupabase?.initError || 'Supabase の接続設定が完了していません。js/supabaseConfig.js を設定してください。';
                noticeEl.style.display = 'block';
            } else {
                noticeEl.style.display = 'none';
            }
        }
        if (submitBtn) {
            submitBtn.disabled = !isConfigured;
        }

        const modal = document.getElementById('authModal');
        if (modal) {
            modal.style.display = 'flex';
        }
    },

    closeAuthModal() {
        const modal = document.getElementById('authModal');
        if (modal) modal.style.display = 'none';
        this.clearAuthMessage();
    },

    getFormCredentials() {
        const email = document.getElementById('authEmail')?.value.trim() || '';
        const password = document.getElementById('authPassword')?.value || '';
        const passwordConfirm = document.getElementById('authPasswordConfirm')?.value || '';

        if (!email) {
            this.showAuthMessage('メールアドレスを入力してください。', 'error');
            return null;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            this.showAuthMessage('有効なメールアドレス形式で入力してください。', 'error');
            return null;
        }
        if (password.length < 6) {
            this.showAuthMessage('パスワードは6文字以上で入力してください。', 'error');
            return null;
        }
        if (this.mode === 'signup' && password !== passwordConfirm) {
            this.showAuthMessage('確認用パスワードが一致しません。', 'error');
            return null;
        }

        return { email, password };
    },

    async handleSignIn() {
        const client = window.KakeiSupabase?.getClient();
        if (!client) return;

        const creds = this.getFormCredentials();
        if (!creds) return;

        const submitBtn = document.getElementById('authSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;
        this.showAuthMessage('ログインしています...', 'info');

        try {
            const { data, error } = await client.auth.signInWithPassword({
                email: creds.email,
                password: creds.password
            });

            if (error) {
                this.showAuthMessage(this.translateAuthError(error.message), 'error');
                return;
            }

            this.user = data.user;
            if (window.KakeiStorage) {
                window.KakeiStorage.setCloudUser(data.user);
            }
            this.closeAuthModal();
            await this.handlePostLoginFlow();
        } catch (err) {
            console.error('ログインエラー:', err);
            this.showAuthMessage('ログイン処理中に通信エラーが発生しました。', 'error');
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    },

    async handleSignUp() {
        const client = window.KakeiSupabase?.getClient();
        if (!client) return;

        const creds = this.getFormCredentials();
        if (!creds) return;

        const submitBtn = document.getElementById('authSubmitBtn');
        if (submitBtn) submitBtn.disabled = true;
        this.showAuthMessage('アカウントを登録しています...', 'info');

        try {
            const { data, error } = await client.auth.signUp({
                email: creds.email,
                password: creds.password
            });

            if (error) {
                this.showAuthMessage(this.translateAuthError(error.message), 'error');
                return;
            }

            if (data.session && data.user) {
                this.user = data.user;
                if (window.KakeiStorage) {
                    window.KakeiStorage.setCloudUser(data.user);
                }
                this.closeAuthModal();
                await this.handlePostLoginFlow();
            } else {
                this.showAuthMessage('確認メールを送信しました。メール内のリンクを開いたあと、ログインしてください。', 'success');
            }
        } catch (err) {
            console.error('新規登録エラー:', err);
            this.showAuthMessage('新規登録処理中に通信エラーが発生しました。', 'error');
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    },

    async handleSignOut() {
        if (!confirm('ログアウトしますか？\n（ログアウト後は画面上のクラウドデータ表示がクリアされます）')) {
            return;
        }

        const client = window.KakeiSupabase?.getClient();
        if (!client) return;

        try {
            const { error } = await client.auth.signOut();
            if (error) throw error;

            this.user = null;
            this.migrationHandledForSession = false;
            this.handledUserId = null;
            this.postLoginPromise = null;
            if (window.KakeiStorage) {
                window.KakeiStorage.setCloudUser(null);
            }
            this.refreshAllAppModules();
            this.updateAuthUI();
        } catch (err) {
            console.error('ログアウトエラー:', err);
            alert('ログアウトに失敗しました: ' + (err.message || err));
        }
    },

    async handlePostLoginFlow() {
        if (!this.user) return;
        if (this.postLoginPromise) {
            return this.postLoginPromise;
        }
        if (this.handledUserId === this.user.id && this.migrationHandledForSession) {
            return;
        }

        const targetUserId = this.user.id;
        this.postLoginPromise = (async () => {
            this.migrationHandledForSession = true;
            this.handledUserId = targetUserId;
            const shownMigration = await this.promptMigrationIfLocalExists(false);
            if (!shownMigration) {
                await this.syncNow(false);
            }
        })();

        try {
            await this.postLoginPromise;
        } finally {
            this.postLoginPromise = null;
        }
    },

    async promptMigrationIfLocalExists(forceCheck = false) {
        if (!this.user || !window.KakeiStorage) return false;
        const localData = window.KakeiStorage.getLocalMigrationData();
        if (!localData.hasAny) {
            if (forceCheck) {
                alert('この端末の localStorage に移行対象のデータはありません。');
            }
            return false;
        }

        let cloudHasRecords = false;
        try {
            cloudHasRecords = await window.KakeiStorage.hasCloudRecordsAsync();
        } catch (err) {
            console.warn('クラウドデータ確認に失敗:', err);
        }

        const summaryEl = document.getElementById('migrationSummaryText');
        const msgEl = document.getElementById('migrationStatusMsg');
        if (msgEl) msgEl.style.display = 'none';

        if (summaryEl) {
            const countText = localData.hasRecords
                ? `家計簿データ ${localData.records.length} 件`
                : 'アプリ設定';
            if (cloudHasRecords) {
                summaryEl.textContent = `この端末に未移行の${countText}が見つかりました。クラウド側の既存データに統合しますか？`;
            } else {
                summaryEl.textContent = `この端末に${countText}が保存されています。ログインしたアカウントのクラウド領域へ移行しますか？`;
            }
        }

        const modal = document.getElementById('migrationModal');
        if (modal) {
            modal.style.display = 'flex';
            return true;
        }
        return false;
    },

    closeMigrationModal() {
        const modal = document.getElementById('migrationModal');
        if (modal) modal.style.display = 'none';
    },

    async skipMigrationAndLoadCloud() {
        this.closeMigrationModal();
        await this.syncNow(false);
    },

    async executeMigration() {
        if (!this.user || !window.KakeiStorage) return;

        const confirmBtn = document.getElementById('confirmMigrationBtn');
        const skipBtn = document.getElementById('skipMigrationBtn');
        const msgEl = document.getElementById('migrationStatusMsg');

        if (confirmBtn) confirmBtn.disabled = true;
        if (skipBtn) skipBtn.disabled = true;
        if (msgEl) {
            msgEl.textContent = 'クラウドへデータを移行しています...';
            msgEl.className = 'auth-message info';
            msgEl.style.display = 'block';
        }

        try {
            const migratedCount = await window.KakeiStorage.migrateLocalDataToCloudAsync();
            this.closeMigrationModal();
            this.refreshAllAppModules();
            this.updateAuthUI();
            alert(`クラウドへのデータ移行が完了しました！（${migratedCount} 件のレコード）`);
        } catch (err) {
            console.error('データ移行エラー:', err);
            if (msgEl) {
                msgEl.textContent = `移行に失敗しました: ${err.message || '通信またはDB設定をご確認ください'}`;
                msgEl.className = 'auth-message error';
                msgEl.style.display = 'block';
            }
        } finally {
            if (confirmBtn) confirmBtn.disabled = false;
            if (skipBtn) skipBtn.disabled = false;
        }
    },

    async syncNow(showErrorAlert = false) {
        if (!this.user || !window.KakeiStorage || this.isSyncing) return;

        this.isSyncing = true;
        this.updateAuthUI();

        try {
            await window.KakeiStorage.syncFromCloud();
            this.refreshAllAppModules();
        } catch (err) {
            console.error('クラウド同期エラー:', err);
            if (showErrorAlert) {
                alert('クラウドとの同期に失敗しました。\nテーブル設定（supabase_schema.sql）やネットワーク接続をご確認ください。\n詳細: ' + (err.message || err));
            }
        } finally {
            this.isSyncing = false;
            this.updateAuthUI();
        }
    },

    refreshAllAppModules() {
        if (window.KakeiSettingsManager && typeof window.KakeiSettingsManager.reloadFromStorage === 'function') {
            window.KakeiSettingsManager.reloadFromStorage();
        }
        if (window.KakeiSpeechManager && typeof window.KakeiSpeechManager.reloadFromStorage === 'function') {
            window.KakeiSpeechManager.reloadFromStorage();
        }
        if (window.KakeiRecordManager && typeof window.KakeiRecordManager.reloadFromStorage === 'function') {
            window.KakeiRecordManager.reloadFromStorage();
        }
        if (window.KakeiCalendarManager) {
            window.KakeiCalendarManager.refreshCalendar();
        }
        if (window.KakeiChartManager) {
            if (typeof window.KakeiChartManager.initCategoryFilters === 'function') {
                window.KakeiChartManager.initCategoryFilters();
            }
            window.KakeiChartManager.refreshCharts();
        }
        if (window.KakeiJointAccountManager) {
            window.KakeiJointAccountManager.renderAll();
        }
    },

    updateAuthUI() {
        const badgeEl = document.getElementById('headerSyncBadge');
        const emailEl = document.getElementById('headerUserEmail');
        const syncNowBtn = document.getElementById('syncNowBtn');
        const openAuthBtn = document.getElementById('openAuthModalBtn');
        const logoutBtn = document.getElementById('headerLogoutBtn');

        const guestView = document.getElementById('settingsAuthGuestView');
        const userView = document.getElementById('settingsAuthUserView');
        const settingsEmail = document.getElementById('settingsUserEmail');
        const settingsSyncTime = document.getElementById('settingsLastSyncTime');
        const settingsMigrateBtn = document.getElementById('settingsMigrateLocalBtn');

        const isLoggedIn = !!this.user;

        if (badgeEl) {
            if (this.isSyncing) {
                badgeEl.textContent = '🔄 同期中...';
                badgeEl.className = 'sync-status-badge sync-busy';
            } else if (isLoggedIn) {
                badgeEl.textContent = '☁️ クラウド保存';
                badgeEl.className = 'sync-status-badge sync-cloud';
            } else {
                badgeEl.textContent = '💾 端末のみ保存';
                badgeEl.className = 'sync-status-badge sync-guest';
            }
        }

        if (emailEl) {
            emailEl.style.display = isLoggedIn ? 'inline' : 'none';
            emailEl.textContent = isLoggedIn ? (this.user.email || '') : '';
        }
        if (syncNowBtn) {
            syncNowBtn.style.display = isLoggedIn ? 'inline-flex' : 'none';
            syncNowBtn.disabled = this.isSyncing;
        }
        if (openAuthBtn) openAuthBtn.style.display = isLoggedIn ? 'none' : 'inline-flex';
        if (logoutBtn) logoutBtn.style.display = isLoggedIn ? 'inline-flex' : 'none';

        if (guestView) guestView.style.display = isLoggedIn ? 'none' : 'flex';
        if (userView) userView.style.display = isLoggedIn ? 'flex' : 'none';

        if (settingsEmail) {
            settingsEmail.textContent = isLoggedIn ? (this.user.email || '-') : '-';
        }
        if (settingsSyncTime) {
            const syncDate = window.KakeiStorage?.lastSyncedAt;
            settingsSyncTime.textContent = syncDate
                ? syncDate.toLocaleString('ja-JP')
                : (isLoggedIn ? '同期待ち' : '-');
        }
        if (settingsMigrateBtn) {
            const hasLocal = !!(isLoggedIn && window.KakeiStorage && window.KakeiStorage.getLocalMigrationData().hasAny);
            settingsMigrateBtn.style.display = hasLocal ? 'inline-flex' : 'none';
        }
    },

    showAuthMessage(message, type = 'info') {
        const el = document.getElementById('authMessage');
        if (!el) return;
        el.textContent = message;
        el.className = `auth-message ${type}`;
        el.style.display = 'block';
    },

    clearAuthMessage() {
        const el = document.getElementById('authMessage');
        if (!el) return;
        el.textContent = '';
        el.style.display = 'none';
    },

    translateAuthError(msg) {
        if (!msg) return '認証エラーが発生しました。';
        if (msg.includes('Invalid login credentials')) {
            return 'メールアドレスまたはパスワードが正しくありません。';
        }
        if (msg.includes('Email not confirmed')) {
            return 'メールアドレスの確認が完了していません。受信メールのリンクを確認してください。';
        }
        if (msg.includes('User already registered')) {
            return 'このメールアドレスはすでに登録されています。「ログイン」タブからログインしてください。';
        }
        if (msg.includes('Password should be at least')) {
            return 'パスワードは6文字以上で入力してください。';
        }
        return `エラー: ${msg}`;
    }
};

window.KakeiAuthManager = AuthManager;
