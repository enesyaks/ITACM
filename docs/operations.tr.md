# ITACM · İşletim ve API rehberi

[← README](../README.tr.md)

## 🌍 Sunucuya kurulum

Compose dosyası Docker'ı olan her sunucuda değişmeden çalışır. 8000 portunun önüne TLS'li bir ters proxy (Caddy / Nginx / Traefik) koyun ve frontend origin'iniz farklıysa `CORS_ORIGINS` değerini ona göre ayarlayın.

### Ters proxy / Cloudflare arkasında

Rate-limit ve brute-force koruması istemci IP'sine göre çalışır; önde bir proxy varsa uygulamaya bunu **söylemelisiniz**, yoksa tüm ziyaretçiler proxy'nin IP'sinde toplanıp tek kişi gibi engellenir:

- `.env`'de **`TRUST_PROXY=1`** ayarlayın. Uygulama gerçek istemciyi `CF-Connecting-IP` (Cloudflare arkasında) veya `X-Forwarded-For`'dan çözer. Güvenilir proxy tanımlı değilken ham TCP peer'i kullanır, böylece başlıklar limit atlatmak için sahtelenemiyor.
- **Origin'i yalnızca proxy'ye kilitleyin.** `TRUST_PROXY=1` iken uygulama bu IP başlıklarına güvenir; origin'e doğrudan ulaşan biri bunları spoof edebilir. **Cloudflare Tunnel** kullanın (origin'in public portu olmaz) ya da origin firewall'ını [Cloudflare IP aralıklarına](https://www.cloudflare.com/ips/) kısıtlayıp Authenticated Origin Pulls açın.
- Cloudflare'de **Rocket Loader, Auto Minify (JS/HTML) ve Email Obfuscation KAPATIN** — script'i değiştirir/enjekte ederler ve sıkı `script-src 'self'` CSP'si bunları bloklar. SSL modu **Full (strict)**; `/api/*` için **cache bypass** kuralı.

Yönetilen platformlarda (Railway, Render, Fly.io, Cloud Run…) `Dockerfile`'ı dağıtın, bir Postgres eklentisi bağlayın ve aynı ortam değişkenlerini (`DATABASE_URL`, `PGSSL=true`, `JWT_SECRET`, `ADMIN_*`) ayarlayın. Şema ve migration'lar açılışta otomatik uygulanır.

---

## ⬆️ Güncelleme

Sürümler etiketlenir (`v1.1.0`, …) ve [Releases](https://github.com/enesyaks/ITACM/releases) altında listelenir; nelerin değiştiği için [`CHANGELOG.md`](../CHANGELOG.md) dosyasına bakın. Şema migration'ları açılışta otomatik çalıştığından güncelleme sadece çek-ve-yeniden başlat kadar basittir:

```bash
git pull                       # ya da yayınlanmış imaj kullanıyorsanız: docker compose pull
docker compose up -d --build
```

Önce bir yedek alın (`npm run backup`) — tek satır, geri dönüşü kolaylaştırır. Yeni sürüm açıldıktan sonra çalışan sürüm `GET /api/health` (`version` alanı) üzerinden görülür ve **Yardım → Hakkında** ekranında gösterilir. **Owner** yeni bir sürümde ilk kez giriş yaptığında, güncellemeyi duyuran bir popup çıkar; böylece en azından sistemi kullananların haberi olur.

**İsteğe bağlı — yeni sürüm çıkınca haber al.** Owner bunu **Integrations → Software updates** (Yazılım güncellemeleri) altından açabilir (ya da varsayılan olarak `UPDATE_CHECK=1` ayarlanır). Açıkken sunucu günde bir kez GitHub'a yeni bir release var mı diye bakar; varsa Owner'a "güncelleme mevcut" popup'ı (release linkiyle) gösterir. **Varsayılan kapalıdır** — internete kapalı/air-gapped kurulumlar hiçbir dış istek atmaz. Depoyu `UPDATE_CHECK_REPO` ile, özel depo veya daha yüksek limit için `UPDATE_CHECK_TOKEN` (`GITHUB_TOKEN` de olur) ile ayarlayabilirsin.

---

## 💾 Yedekleme & kurtarma

PostgreSQL cihazlar, personel, tutanaklar, sözleşmeler, ayarlar (SMTP, şirket, zimmet şablonları) ve denetim geçmişini tutar. **Yüklenen belgeler** `app-data` volume'ünde (`DATA_DIR/documents`) durur — yalnızca veritabanında değil.

```bash
npm run backup                 # → backups/itacm-YYYYMMDD-HHMMSS.sql.gz  (yalnızca DB)
npm run restore backups/itacm-20260707-120000.sql.gz   # mevcut DB'yi değiştirir (onay ister)

# Tam sistem taşıma (DB + belgeler) — arayüzde de var:
npm run migrate:export         # → migrations/itacm-migrate-… (+ varsa .zip)
npm run migrate:import path/to/itacm-migrate-… [--yes]
```

İlk açılışta **Yeni kurulum** veya **Başka sunucudan taşı** seçilir. Kaynak `.env` içindeki `JWT_SECRET`'i hedefe kopyalayın (SMTP şifre çözümü için gerekli). Owner ayrıca **Integrations → System migration** ile dışa aktarabilir.

`backups/` / `migrations/` klasörlerini güvenli bir yere kopyalayın veya DB yedeğini cron ile zamanlayın, ör. her gün 02:00'de:

```cron
0 2 * * *  cd /path/to/ITACM && npm run backup
```

### Veritabanı parolasını değiştirme

`POSTGRES_PASSWORD`, veritabanı hacmi ilk oluşturulduğunda sabitlenir. **`.env` içinde değiştirip yeniden başlatmak işe yaramaz** — API kimlik doğrulaması başarısız olur. Veri kaybetmeden güvenle döndürmek için:

```bash
npm run change-db-password
```

> [!WARNING]
> **Asla `docker compose down -v` çalıştırmayın.** `-v` bayrağı veritabanı hacmini siler ve tüm verinizi kalıcı olarak yok eder. API `password authentication failed` derse `npm run change-db-password` çalıştırın (veya `.env`'deki eski parolayı geri koyun) — hacmi silmeyin.

### Kilitlenen Owner'ı kurtarma (parola / MFA unutuldu)

**Ağ üzerinden "parolamı unuttum" endpoint'i YOKTUR** — tasarım gereği, kimse hesabı uzaktan sıfırlayamasın diye. Kurtarma sunucuda çalışır (sunucuya erişebilmek = meşru operatör olduğunuzun kanıtı):

```bash
# parolayı sıfırla (ilk girişte değiştirmeye zorlar, tüm oturumları iptal eder)
docker compose exec api npm run reset-password -- owner@example.com

# iki adımlı doğrulamayı da temizle — uygulamasını kaybeden herkes için (Owner ilk girişte yeniden kurar)
docker compose exec api npm run reset-password -- owner@example.com --clear-mfa

# üretilen yerine belirli bir parola koy
docker compose exec api npm run reset-password -- owner@example.com --password 'NewStrongPass123'
```

> [!IMPORTANT]
> **Doğrulama anahtarları ve `JWT_SECRET`.** İki adımlı doğrulama anahtarları `JWT_SECRET` değerinden türetilen bir anahtarla şifrelenir. Bu değer değişir ya da kaybolursa uygulamadaki kodlar çalışmaz, giriş ekranı nedenini yazar. Parolalar etkilenmez. Bu, yalnız Owner'ı değil iki adımlı doğrulaması açık **herkesi** etkiler. Yedek kodla girip iki adımlı doğrulamayı yeniden kurun. Yedek kodu olmayan her hesap için yukarıdaki `--clear-mfa` komutunu o kişinin e-postasıyla çalıştırın. Komut parolayı da sıfırlar ve kapalı hesabı yeniden açar.
>
> **Bu sürümden önce alınan yedekler bu anahtarları hâlâ düz metin taşır.** Gerekmeyen eski yedekleri yerelde ve uzakta silin. Başkasının eline geçmiş olabilecek bir yedek varsa içindeki hesaplarda iki adımlı doğrulamayı yeniden kurun.

> Sunucuya (shell/DB) zaten erişmiş bir saldırgan bunu da yapabilir — ama `.env`'den `JWT_SECRET`'i okuyup istediği oturumu forge da edebilir. Sunucu ele geçmesi **her** self-hosted uygulama için tam ele geçirmedir; host'u koruyun (yalnızca anahtarlı SSH, firewall, `chmod 600 .env`, sunucu dışında şifreli yedek, ideal olarak origin'in hiç public portu olmaması için Cloudflare Tunnel).

---

## ⚙️ Yapılandırma referansı

| Değişken | Zorunlu | Açıklama |
|---|:---:|---|
| `PORT` / `API_PORT` | – | HTTP portu (varsayılan `8000`) |
| `CORS_ORIGINS` | – | Virgülle ayrılmış izinli origin'ler (boş = same-origin) |
| `DATABASE_URL` | ✅ | `postgres://user:pass@host:5432/db` (ya da `POSTGRES_URL`) |
| `PGSSL` | – | Yönetilen Postgres için TLS üzerinden `true` |
| `JWT_SECRET` | ✅ | En az 32 karakter — `openssl rand -hex 32` |
| `JWT_EXPIRES_IN` | – | Token ömrü (varsayılan `12h`) |
| `ADMIN_EMAIL` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` | – | İlk çalıştırma Owner tohumu (boşsa parola otomatik üretilir) |
| `TRUST_PROXY` | – | Ters proxy / Cloudflare arkasında `1` (veya hop sayısı) — rate-limit gerçek istemci IP'sine göre çalışsın diye. Varsayılan kapalı. |
| `ZIMMET_OCR` | – | **Taranmış** zimmet PDF'lerini OCR ile okumanın varsayılanı. Yalnızca varsayılan — **Ayarlar → Entegrasyonlar**'daki anahtar veritabanında tutulur ve bunu ezer, yani OCR'ı açıp kapatmak için yeniden başlatma gerekmez. Ayarlanmadıkça kapalı. |
| `ZIMMET_OCR_LANGS` / `ZIMMET_OCR_LANG_PATH` / `ZIMMET_OCR_MAX_PAGES` | – | OCR dilleri (varsayılan `tur+eng`), `<dil>.traineddata` dosyalarının bulunduğu dizin (varsayılan `DATA_DIR/tessdata` — dosyalar oradaysa sunucu hiç internete çıkmaz; [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast)'tan indirin) ve grup başına sayfa bütçesi (varsayılan `40`). |

Docker compose ile `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` hem veritabanı konteynerini hem de API'nin `DATABASE_URL`'ini besler.

---

## 🔌 API referansı

Tüm yanıtlar `{ success, data }` veya `{ success: false, error, details? }` biçimindedir. `login` / `health` dışındaki tüm uç noktalar `Authorization: Bearer <TOKEN>` gerektirir. Her router `authenticate` uygular; yazma/silme işlemleri ayrıca rol gerektirir.

| Metot | Uç nokta | Roller | Açıklama |
|---|---|---|---|
| POST | `/api/auth/login` | herkese açık | E-posta/parola → JWT |
| POST | `/api/auth/verify-token` | herhangi | Token doğrula, profil + izinleri döndür |
| GET/POST | `/api/auth/users` | Admin | BT kullanıcıları listele / oluştur |
| PATCH | `/api/auth/users/:uid/role` · `/status` | Admin/Owner | Rol değiştir · pasifleştir/aktifleştir (kayıtlı) |
| DELETE | `/api/auth/users/:uid` | Owner | BT kullanıcısı sil (kayıtlı) |
| GET | `/api/dashboard/stats` | tümü | KPI'lar, uyarılar, son hareketler |
| GET | `/api/assets` · `/:id` | tümü | Envanter listesi (`?status=&category=&search=`) · detay + geçmiş |
| POST/PUT | `/api/assets` · `/:id` | Admin, Helpdesk | Donanım & altyapı oluştur / güncelle |
| POST | `/api/assets/:id/return` | Admin, Helpdesk | Zimmetli cihazı stoğa iade et |
| POST | `/api/handovers` | Admin, Helpdesk | **Atomik zimmet sepeti** (aşağıda) |
| GET | `/api/handovers` · `/:id` | tümü | Tutanaklar (yazdırılabilir formu besler) |
| GET/POST | `/api/onboardings` … `/:id/complete` · `/cancel` | Admin, Helpdesk | İşe alım planla / tamamla / iptal |
| POST | `/api/employees/:id/offboard` | Admin, Helpdesk | İşlemsel çıkış (offboarding) tasfiyesi |
| GET/POST | `/api/maintenance` · `/:id/close` | Admin, Helpdesk | Onarım kayıtları / gönder / kapat (`{scrap:true}`) |
| GET | `/api/employees` | tümü | Rehber + zimmet seçici |
| POST/PUT | `/api/employees` · `/:id` | Admin, Helpdesk | Oluştur / güncelle |
| GET/POST | `/api/licenses` · `/:id/assign` · `/revoke` | Admin, Helpdesk | Koltuk havuzları + atomik al/bırak |
| GET/POST | `/api/lines` · `/:id/assign` · `/unassign` | Admin, Helpdesk | Hatlar + geçmiş |
| GET/POST | `/api/providers` · `/contracts` | Admin, Helpdesk | Tedarikçi & sözleşmeler (+ belge yükleme/indirme) |
| GET/POST | `/api/consumables` · `/:id/adjust` | Admin, Helpdesk | Stok + atomik hareketler |
| GET/POST | `/api/counts` · `/:id/scan` · `/close` | Admin, Helpdesk | Fiziksel sayım oturumları |
| GET/PUT | `/api/catalog/*` | Admin, Helpdesk | Katalog, lokasyon, departman, ayarlar |
| POST | `/api/import/inventory` | Admin, Helpdesk | Excel/CSV taşıma (kuru çalıştırma + işleme) |
| POST | `/api/import/zimmet/analyze` · `/commit` | `handover_document:upload` + `employee:view_handover` | **Toplu zimmet PDF içe aktarımı** — ayır + isim eşle, bekleyen gruba yaz, sonra profillere ekle |
| GET | `/api/audit` · `/:bucket/:id` | Owner, Admin | Birleşik denetim zaman çizelgesi + olay detayı |
| GET | `/api/documents/:id/download` | tümü | Kayıtlı belgeyi akıt (inline/attachment) |
| POST | `/api/ai/query` | personel | **AI asistanı** — SSE akışı, araç döngüsü, korumalı salt-okunur sorgular (kullanıcı başına hız sınırlı) |
| GET | `/api/ai/status` | personel | Asistanın durumu (sağlayıcı/model) |
| GET/PUT/DELETE | `/api/ai/config` | integration:read / manage | AI ayarlarını oku / kaydet / temizle (API anahtarı şifreli, maskeli) |
| GET/POST/PUT | `/api/tickets` · `/:id` · `/:id/comments` · `/documents` | `ticket:*` | Kayıtlar/talepler — liste, detay, oluştur, güncelle, yorum, ekler (3 seviyeli görünürlük), CSAT |
| GET/PUT | `/api/tickets/workflow` · `/sla` · `/categories/manage` · `/report` | ticket:read / configure / report | Durum geçişleri + otomatik kapatma, SLA politikası, yönetilen kategoriler, servis masası raporları |
| GET/POST | `/api/approvals` · `/:id/decide` · `/request-templates` | `approval:*` / ticket:manage | Çok adımlı onay zincirleri, karar verme, talep şablonu editörü |
| GET/POST | `/api/problems` · `/api/changes` | `problem:*` / `change:*` | Problem kayıtları (kök neden/geçici çözüm) · değişiklik talepleri (risk, CAB onayı, plan) |
| GET/POST | `/api/kb` · `/:id/documents` | ticket:read / ticket:manage | Bilgi bankası makaleleri + ekleri (yayımla/taslak) |
| GET/POST/PATCH/DELETE | `/api/companies` · `/options` · `/:id` · `/:id/default` | settings:manage (`/options`: tümü) | **Firmalar** — kendi antet, adres ve zimmet şartlarına sahip tüzel kişilikler; `options` tüm ekranlardaki seçicileri besler |
| GET/PUT | `/api/integrations/inbound-mail` · `/test` · `/poll` · `/blocklist` · `/release` | integration:read / manage | E-postadan kayıt açma (IMAP) — yapılandırma (parola şifreli, maskeli), bağlantı testi, elle çekme, engellenen göndericiler + toplu posta filtresi, filtrenin atladığı bir postayı yine de kayda çevirme |
| GET/PUT/POST | `/api/integrations/mail-oauth/apps` · `/status` · `/start` · `/callback` · `/disconnect` | integration:read / manage (`callback`: state'e bağlı) | **Bağlı posta kutusu (OAuth2)** — Microsoft / Google uygulamasını bir kez tanımla, oturum aç, hem IMAP hem SMTP'ye hizmet eden şifreli bir yenileme jetonu sakla |
| GET/POST | `/api/me/tickets` · `/approvals/:id/context` · `/kb` | Portal (self-service) | Kendi kayıtları + yanıtları, bekleyen onaylar için onaycı iş kaydı, yayımlanmış bilgi bankası — yalnızca çağıranın kapsamında |

<details>
<summary><b>Atomik zimmet sepeti — nasıl çalışır</b></summary>

<br />

```http
POST /api/handovers
{
  "employeeId": "…",
  "documentType": "single",
  "items": [
    { "assetId": "…", "conditionNote": "Yeni, kutusu açılmamış" },
    { "assetId": "…", "conditionNote": "Kullanılmış, iyi durumda" }
  ]
}
```

**Tek işlemde** (Postgres `BEGIN … FOR UPDATE`): her cihaz `In Stock` olarak doğrulanır → tutanak belgesi oluşturulur → her cihaz personele bağlı `Assigned` durumuna geçer → personelin `activeAssetCount` değeri artırılır → cihaz başına bir denetim satırı yazılır.

**Herhangi** bir cihaz kilitliyse API `409` ve cihaz bazlı çakışma listesi döner, **hiçbir şey yazılmaz**. Satır kilitleri / işlem yeniden denemeleri iki operatörün aynı laptobu aynı anda zimmetlemesini imkânsız kılar.

</details>

---

## 🔒 Güvenlik notları

- **Sırlar depoda tutulmaz.** `.env` git tarafından yok sayılır; kurulum sihirbazı onu `0600` izinle yazar ve sizin için güçlü bir `JWT_SECRET` ve DB parolası üretir. Veritabanı yedekleri (`backups/`) da git dışındadır.
- **Kimlik doğrulama:** parolalar bcrypt ile hash'lenir (maliyet 12); JWT'ler HS256 ile imzalanır ve doğrulamada algoritma **sabitlenir**; giriş tek bir hata mesajı ve sabit-zamanlı karşılaştırma kullanır (bilinmeyen e-postalar için sahte hash) — böylece hesap sayımı için kullanılamaz; her istek kullanıcı satırını yeniden denetler, rol/pasifleştirme/silme anında geçerli olur; **`Owner` hesapları TOTP MFA etkinleştirmek zorundadır** — etkinleştirene kadar middleware, MFA kaydı / token doğrulama / çıkış dışındaki tüm yolları engeller.
- **Erişim kontrolü:** her API router'ı `authenticate` uygular, değiştiren rotalar `requireRole(...)` ekler. Denetim kaydı, saklamadan önce hassas anahtarları (parola, token, key) **maskeler**.
- **Yüklemeler:** belge rotaları gerçek dosya türünü **magic byte** ile doğrular (istemcinin iddiasına değil) ve her dosyayı 8 MB ile sınırlar; indirmeler temizlenmiş bir `Content-Disposition` ayarlar. Tüm SQL parametrelidir; tüm gösterilen değerler HTML olarak kaçışlanır.
- **Sıkılaştırma:** katı Content-Security-Policy (satır içi script yok, self-only), HSTS, nosniff / frame-deny / referrer / permissions-policy başlıkları, giriş hız sınırı (20 / 15 dk / IP), global API hız sınırı (1000 / 5 dk / IP), varsayılan same-origin CORS, 1 MB varsayılan gövde limiti, `x-powered-by` kapalı, ilk kullanımdan sonra kendini kilitleyen tek seferlik onboarding uç noktası ve `npm audit`-temiz bağımlılık ağacı.
- **Servis masası sınırları:** Portal kullanıcıları yol düzeyinde `/api/me/*` ile sınırlıdır ve her okuma kendi personel kaydına daraltılır; kayıt yorumları ve ekleri üç görünürlük seviyesi taşır (**herkese açık / yalnızca onaycı / yalnızca BT**) ve bu, her okuma yolunun SQL `WHERE` cümlesinde uygulanır — dahili notlar talep sahibine, yalnızca-BT notları onaycıya asla ulaşmaz. **E-postadan kayıt açma**, talep sahibini (ve `[REQ-N]` çapraz bağını) yalnızca sağlayıcı tarafından doğrulanmış bir **DMARC geçişinde** eşleştirir; sahte bir `From` başkasının adına kayıt açamaz. E-postayla gelen bir yanıt ise kayda yalnızca gönderen o kaydın talep sahibiyse (veya DMARC ile doğrulanmışsa) eklenir; kimse kayıt numarasını tahmin ederek içeri yorum düşemez. Bağlı posta kutularının OAuth yenileme jetonları şifreli saklanır ve otomatik döndürülür; bağlantı akışı `state` değerini tarayıcıya bağlar ve JWT algoritmasını sabitler.
- **Taşıma:** API'nin önüne HTTPS koyun (Caddy / Nginx / Traefik). Frontend origin'iniz farklıysa `CORS_ORIGINS` değerini tam origin'inize ayarlayın.

[Sistem sağlığı, depolama ve yük testi](storage.tr.md)
