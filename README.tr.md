<div align="center">

# 🖥️ ITACM — IT Asset Control Pro

### Kendi sunucunuzda BT envanteri ve servis masası

Bir cihazın kaydından çalışana teslimine, destek talebinden sözleşme yenilemesine kadar tüm süreci aynı uygulamada takip edin.

<br />

[![Lisans: MIT](https://img.shields.io/badge/Lisans-MIT-22c55e.svg?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.13-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![Self-hosted](https://img.shields.io/badge/Kendi--sunucunuzda-100%25-0ea5e9?style=flat-square)](#-hızlı-başlangıç--docker-compose)
[![Build adımı yok](https://img.shields.io/badge/Arayüz-Build%20adımı%20yok-f59e0b?style=flat-square)](#-proje-yapısı)
[![Mobil uyumlu](https://img.shields.io/badge/Mobil-uyumlu-8b5cf6?style=flat-square)](#-mobil-uyumlu)
[![i18n](https://img.shields.io/badge/i18n-12%20dil-14b8a6?style=flat-square)](#-öne-çıkan-özellikler)
[![Web sitesi](https://img.shields.io/badge/Web%20sitesi-itacm.site-6366f1?style=flat-square)](https://itacm.site/)

<br />

[🇬🇧 English →](README.md) · **🇹🇷 Türkçe**

<br />

📘 **Yeni misin?** Basit, kopyala-yapıştır [**görsel kurulum rehberini**](https://enesyaks.github.io/ITACM/install-guide.html) izle — 12 dilde.

<br />

[![Türkçe tanıtım videosunu izle](docs/media/cover-tr.jpg)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

[**Türkçe tanıtım videosunu izle**](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4) · [MP4 indir](https://github.com/enesyaks/ITACM/releases/download/v1.12.0/itacm-tr.mp4) · 36 saniye · Demo verileri

</div>

---

## 📑 İçindekiler

- [Neden ITACM?](#-neden-itacm)
- [Ekran görüntüleri](#-ekran-görüntüleri)
- [Öne çıkan özellikler](#-öne-çıkan-özellikler)
- [Modüller](#-modüller)
- [Mobil uyumlu](#-mobil-uyumlu)
- [Teknoloji](#-teknoloji)
- [Hızlı başlangıç — Docker Compose](#-hızlı-başlangıç--docker-compose)
- [Sunucuya kurulum](#-sunucuya-kurulum)
- [Yedekleme & kurtarma](#-yedekleme--kurtarma)
- [Yapılandırma referansı](#-yapılandırma-referansı)
- [API referansı](#-api-referansı)
- [Güvenlik notları](#-güvenlik-notları)
- [Proje yapısı](#-proje-yapısı)
- [Geliştirme](#-geliştirme)
- [Lisans](#-lisans)

---

## 💡 Neden ITACM?

Çoğu envanter aracı ya zamanla çürüyen bir Excel dosyası ya da kendi sunucunuzda barındıramadığınız ağır bir SaaS'tır. ITACM tam ortada durur:

- **Tek komutla çalışır.** `docker compose up -d` size veritabanını, şemayı, ilk yöneticiyi ve tam bir web arayüzünü verir — build adımı yok, ayrı bir frontend kurmanıza gerek yok.
- **Zimmet.** Her cihaz ataması, satır kilitli ve otomik bir işlemdir; şirket markanızla **Zimmet Tutanağı** (yazdırılabilir teslim formu) üretir.
- **Tüm şirket, tek taşıma.** Cihazlar, personel, tutanaklar, sözleşmeler ve denetim geçmişi PostgreSQL'dedir. Yüklenen belgeler dosya sisteminde (`DATA_DIR/documents`); tam taşıma için `npm run migrate:export` kullanın.
- **Envanter sayımı.** Arayüz tamamen duyarlı; mobil alt menü ve kamerayla QR/barkod tarama ile telefonunuzdan sayım yapabilir veya laptop zimmetleyebilirsiniz.
- **Verileriniz sizde kalır.** Telemetri yok, üreticiye bağımlılık yok, MIT lisanslı.

---

## 📸 Ekran görüntüleri

![Panel özeti](docs/screenshots/tr/dashboard.png)

| **Donanım envanteri** | **Ürün kataloğu** |
|:--:|:--:|
| ![Donanım envanteri](docs/screenshots/tr/assets.png) | ![Ürün kataloğu](docs/screenshots/tr/catalog.png) |
| **Ağ topolojisi** | **Sağlayıcılar ve sözleşmeler** |
| ![Ağ topolojisi](docs/screenshots/tr/topology.png) | ![Sağlayıcılar ve sözleşmeler](docs/screenshots/tr/providers.png) |
| **Servis masası panosu** | **Talep ayrıntıları** |
| ![Servis masası panosu](docs/screenshots/tr/board.png) | ![Talep ayrıntıları](docs/screenshots/tr/ticket.png) |
| **Özel rapor oluşturma** | **Barkod etiketi önizlemesi** |
| ![Özel rapor oluşturma](docs/screenshots/tr/builder.png) | ![Barkod etiketi önizlemesi](docs/screenshots/tr/labels.png) |

### Zimmet belgesi ve mobil ekranlar

<div align="center">

<a href="docs/screenshots/tr/receipt.png"><img src="docs/screenshots/tr/receipt.png" width="29%" alt="Zimmet belgesi, 1–13. cihazlar" /></a>
<a href="docs/screenshots/tr/receipt2.png"><img src="docs/screenshots/tr/receipt2.png" width="29%" alt="Zimmet belgesi, 14–21. cihazlar ve iade" /></a>
<a href="docs/screenshots/tr/assets-phone.png"><img src="docs/screenshots/tr/assets-phone.png" width="19%" alt="Mobil envanter" /></a>
<a href="docs/screenshots/tr/tickets-phone.png"><img src="docs/screenshots/tr/tickets-phone.png" width="19%" alt="Mobil servis masası" /></a>

</div>

---

## ✨ Öne çıkan özellikler

<table>
<tr>
<td width="50%" valign="top">

### 🎫 Servis Masası (ITIL uyumlu)
Envanterinizin yanında yaşayan eksiksiz bir ITSM paketi. **Kayıtlar (incident) ve talepler** — **Etki × Aciliyet** ile türetilen öncelik, 7/24 çalışan **SLA** yanıt/çözüm sayaçları (*beklemede* durumunda duraklatma ve ihlal işareti), **Jira tarzı iş akışı editörü** (özel durum geçişleri + *çözülenleri otomatik kapat*), kayıt açılır açılmaz triyajı yapan **otomasyon kuralları** — *konu "toner" içeriyor ve e-postadan geldiyse kategoriyi ata, önceliği düşür, baskı ekibine ver* — kuralı kaydetmeden deneyen test paneli ve kural başına eşleşme sayacı ile, hazır yanıtlar ve kapanışta **CSAT** anketi. **Talep şablonları** self-service **Portal**'ı besler — personelin zimmetini gördüğü aynı giriş — **çok adımlı onay zincirleri** (yönetici → BT ekibi → son onay), vekâlet, hatırlatma ve eskalasyon ile. Org şemasının doğru cevabı vermediği durumlarda — yöneticinin izinli olduğu bir hafta, raporlama hattı dışındaki bir bütçe sahibi — tek bir kayıt **adıyla seçilen bir onaylayıcıya** da gönderilebilir; kimse kaydı kendi kendine onaylatamaz. Yorum ve eklerde **üç seviyeli görünürlük** — *herkese açık*, *yalnızca onaycı*, *yalnızca BT* — fiyat araştırması ve satınalma detaylarını talep sahibinden gizler, onaycıya ise gerekeni gösterir. Ayrıca **Problem** ve **Değişiklik** yönetimi, portal yönlendirmeli **Bilgi Bankası**, geçmiş kayıtların nasıl çözüldüğünü gösteren **"benzer eski kayıtlar"** paneli ve **çift yönlü e-postadan kayıt açma**: gelen posta **DMARC doğrulamalı** gönderici eşlemesiyle kayda dönüşür, personelin yanıtı düzenlenebilir bir *Servis masası — yanıt* şablonuyla ve konuda `[REQ-1234]` taşıyarak geri gider, talep sahibinin cevabı da ekleriyle birlikte kayda herkese açık yorum olarak düşer. Posta kutusu parolayla ya da **Microsoft 365 / Google'a oturum açarak (OAuth2)** bağlanır. **VIP talep sahipleri** — çalışan kartındaki bir işaret — sabitlenmiş bir öncelik yerine yükseltilmiş **aciliyetle** kayıt açar; böylece operatörün kendi Etki × Aciliyet seçimi hiçbir zaman ezilmez.

**Bana ata** düğmesiyle yetkiniz olan açık bir kaydı doğrudan üstlenin. Talep detayında güncel onay adımını ve kararı beklenen kişileri görün. Paralel adımlarda tek onayın yeterli olup olmadığı da gösterilir.

### 🔔 Bildirimler ve e-posta
Çalışanlar portalda taleplerinin ilerleyişini izleyebilir, yanıt yazabilir ve dosya ekleyebilir. Talebi açan kişi ve atanan ekip üyesi ilgili güncellemeleri alır. İK, işe giriş ve işten ayrılış için ayrı e-posta alıcıları tanımlayabilir.

### 🖥 Dahili, mobil uyumlu web arayüzü
Backend'in kendisi sunar — build adımı yok, katı same-origin CSP. 20+ modül, global arama (Cmd/Ctrl+K), QR kodlar, koyu tema uyumu, **kullanıcıya özel özelleştirilebilir tablo sütunları** (göster/gizle + sürükle-sırala, tarayıcıda kalıcı) ve mobil alt menü + kamera tarayıcılı duyarlı kabuk. Sadece `http://localhost:8000` adresini açın.

### 🤝 Atomik zimmet sepeti
Birden çok cihazı tek "ya hep ya hiç" işlemle bir personele atayın; yazdırılabilir Zimmet Tutanağı üretir. Satır kilitleri çift atamayı imkânsız kılar; yeniden yazdırmada orijinal teslim edenin adı korunur.

### 🎨 Zimmet belgesi tasarımı
Çalışan bilgilerini, cihazları ve mobil hatları A4 biçiminde önizleyin. Uzun listelerde belge numarası aynı kalır, cihaz sırası sonraki sayfada devam eder. Her sayfada iki imza alanı bulunur. İade bölümü son sayfada yer alır. Şablon düzenleyicisinde başlıkları, sütunları, iade bölümünü ve dört renk temasını önizleyin.

### 🌐 Ağ & Sunucu envanteri
Altyapı cihazları (switch, firewall, router, sunucu, depolama) kişisel zimmetin **dışında** tutulur — bunun yerine **lokasyon + sorumlu kişi** atanır. Etkileşimli **bağımlılık topolojisi** (lokasyon bazlı grafikler, uplink'ler, siteler arası ebeveynler) ve **kabinet** U-haritaları.

### 🏢 Sağlayıcılar ve sözleşmeler
Sağlayıcıya ait destek bilgilerini, belgeleri, sözleşme sorumlusunu ve maliyetleri birlikte izleyin. Önümüzdeki 60 gün içinde yenilenecek sözleşmeleri filtreleyin ve ihbar süresini kontrol edin.

### 📱 Hat / SIM yönetimi
Kurumsal SIM kartlar ve telefon numaraları birer envanter kalemi: operatör, tarife, ICCID, aylık maliyet. Geçmişiyle birlikte ata / geri al — hatlar personel profilinde ve zimmet formlarında görünür.

### 🧑‍💼 Rehberli işe alım & çıkış
Yeni çalışanın setini planlayın (cihaz + hat rezerve edin), sonra tek zimmete dönüştürün. Çıkış (offboarding) ise **işlemsel bir kontrol listesidir**: personeli pasifleştirmeden önce her cihazı, koltuğu, hattı ve altyapı sorumluluğunu iade eder, devreder, hurdaya ayırır veya satar.

### 🌳 Organizasyon şeması
**Yöneticili** departmanlar, **lead'li** takımlar ve üyeleri; ağ görünümüyle aynı düğüm-bağlantı stilinde **interaktif topoloji grafiği** olarak. Yönetici/lead'i tek tıkla ata veya değiştir, takım ekle, kişileri aralarında taşı. Departmanlar **tek kaynak**: Ürün Kataloğu'ndan eklediğin anında burada belirir, yöneticisi atanmaya hazır. Helpdesk eskalasyonu için ideal — kiminle iletişime geçileceği tek bakışta belli.

### 📄 Toplu zimmet PDF içe aktarımı
Eski imzalı zimmet tutanaklarınız otomatik dağıtılır. Bir ya da yirmi PDF atın — bir dosyada birden çok tutanak olabilir — sunucu **tutanakları tek tek ayırır**, zimmetlenen kişinin adını okur, çalışanla eşler ve her tutanağı o profile ekler. **12 arayüz dilinin hepsinde** çalışır: form başlıkları ve "teslim alan" etiketleri dile göre tanınır, isimler Latin, Kiril, Arap ve CJK alfabelerinde eşleşir (aksana da toleranslı: taramadan `Ayse Yilmaz` okunsa bile `Ayşe Yılmaz`'ı bulur). Siz onaylamadan hiçbir şey yazılmaz: her tutanak **otomatik eşleşti / belirsiz / eşleşme yok** olarak gösterilir, tek tük olanı aranabilir bir seçiciyle düzeltirsiniz. **Taranmış** tutanaklar — içinde okunacak metin olmayan görüntüler — isteğe bağlı **OCR** ile okunur (Türkçe + İngilizce, cihaz üzerinde, hiçbir veri dışarı çıkmaz); **Ayarlar → Entegrasyonlar**'dan açılır. İptal edilen ya da yarıda bırakılan gruplar kendiliğinden temizlenir ve içe aktarım, tekil belge yüklemeyle aynı departman kapsamıyla sınırlıdır — yani elle yükleyemeyeceğiniz bir profile buradan da yazamaz.

### 📄 Lisanslar · 🏷 etiketler · 💱 para birimi
Atomik al/bırak ve 30 günlük süre uyarılı koltuk havuzları. Taranabilir **Code 128** etiketler yazdırın (boyut, alanlar ve kopya sayısı ayarlanabilir, baskı öncesinde önizlenebilir). Maliyetler için uygulama genelinde **görüntüleme para birimi** seçin. Uyarı digest'i (biten lisanslar, düşük stok, EOL, işe alım) SMTP ile **günlük veya haftalık otomatik** gönderilebilir — **Integrations → SMTP & alert digest** (Auto-send: Kapalı / Günlük / Haftalık).
</td>
<td width="50%" valign="top">

### 🏛 Tek kurulumda birden fazla firma
Birden fazla tüzel kişilik işleten bir grup, her şirketi **Ürün Kataloğu → Firmalar** altında — isterse bir üst firmaya bağlı olarak — kendi logosu, adresi, vergi bilgileri ve zimmet şartlarıyla tanımlar. Cihazlar, çalışanlar, hatlar, lisanslar, sözleşmeler, sarf malzemeleri ve sayımlar bir **sahip firma** taşır; Donanım ve Çalışanlar listelerine Firma sütunu ve filtresi gelir. **Zimmet tutanağı çalışanın kendi firması adına düzenlenir** — sayfanın başında o firmanın anteti durur. Kardeş şirkete ait bir cihaz yine aynı çalışana zimmetlenebilir: tutanak o satırlar için **Sahip Firma** sütunu ve cihazın ilgili grup şirketinin mülkiyetinde kaldığını belirten bir kloz ekler; üçüncü bir belge seçeneği ise **her sahip firma için ayrı tutanak** üretir. Antet ve satır bazındaki sahiplik tutanağa **anlık kopyalanır**, böylece yıllar sonra alınan bir çıktı imzalı aslıyla birebir aynı kalır. Raporlara her hazır rapora ve KPI kartlarına uygulanan bir **firma kapsam seçici** ile iki yeni firma raporu eklenir. Tüm alanlar opsiyoneldir ve Ayarlar'daki değerlere geri düşer; **tek firmalı kurulumda hiçbir şey değişmez** — ne ek sütun, ne filtre, ne seçici.

### 🤖 AI asistanı (doğal dil sorguları)
Envanterinizi düz cümleyle sorun, veriye dayalı cevap alın — **sağlayıcıdan bağımsız**: yerel bir **Ollama** modeli ya da bir bulut API'si (OpenAI, DeepSeek, Anthropic, Groq, Mistral, Together, OpenRouter veya kendi uç noktanız). Akışlı yanıtlar, sonuç tabloları, CSV dışa aktarım, otomatik grafikler ve açılır bir "SQL'i göster". Analitik sorular, temel tablolara değil **derlenmiş bir view şeması** üzerine, düşük yetkili bir rol altında **korumalı salt-okunur** sorgu olarak çalışır; her kullanıcının RBAC'ini gözetir (arayüzün göstermediği veriyi asistan da göstermez), dışarı çıkan istekler SSRF korumalıdır ve kullanıcı başına hız sınırı vardır. **Varsayılan olarak kapalıdır** — **Entegrasyonlar → AI** altından açılır.

### 🔐 Rol bazlı erişim kontrolü + izin matrisi
Altı yerleşik rol — `Owner`, `Admin`, `Helpdesk`, `Viewer`, ayrıca **`HR`** (onboarding/offboarding *talebi* oluşturur, yalnızca kendi zimmetini görür) ve **`Portal`** (self-service çalışan girişi, yalnızca kendi cihazlarını görür) — **her** uç noktada uygulanır ve her istekte yeniden denetlenir; değişiklikler anında geçerli olur. Rolden daha ince kontrol mü lazım? IAM matrisinde **özel izin grubu** oluşturun: herhangi bir `resource:action` (ör. `asset:sell`, `license:assign`) verin ve departman / lokasyon / kategori / maliyet limiti ile kısıtlayın. Sahipler hesapları devre dışı bırakabilir veya silebilir — her pasifleştirme/aktifleştirme/silme/rol değişikliği kaydedilir. Giriş yerel e-posta/parola ile; **TOTP MFA** her rol için opsiyonel, **`Owner` hesapları için zorunludur**: bir Owner uygulamayı kullanmadan önce MFA'yı etkinleştirmek zorundadır, kapatamaz ve MFA'sı olmayan hiç kimse Owner'a yükseltilemez. Ayrıca parola değişikliği ve sunucu taraflı çıkış (JWT iptali). **OpenID Connect ile çoklu oturum açma (SSO)** de vardır — davet usulü, varsayılan olarak kapalı: Google Workspace / Microsoft Entra / Okta / Auth0 / Keycloak ile giriş yapılır, PKCE'li Authorization Code akışı kullanılır, hesap **oluşturmaz** (yalnızca ITACM'de zaten var olan, e-postası **doğrulanmış** kullanıcıyı tanır) ve yerel parola girişi acil durum yolu olarak açık kalır. Arayüzden yapılandırılır: **Entegrasyonlar → SSO**. **Active Directory / LDAP** entegrasyonu da vardır: personel dizin parolasıyla giriş yapabilir (yine davet usulü), çalışan listesi ile ünvan/departman/yönetici bilgisi dizinden senkronize edilir — yönetici bilgisi onay zincirini kendiliğinden besler — ve **grup → rol** eşlemesiyle BT hesapları açılabilir (`Owner` bu yolla asla verilmez). Senkronize edilen çalışanlara **self-servis portal girişi** de açtırılabilir: geçici parola üretilmez, kimseden parola değiştirmesi istenmez, personel doğrudan **dizin parolasıyla** girer. Dizin hesabının yerel parolası olmadığı için hesap ekranı parola formu yerine parolanın nerede değiştirileceğini yazar ve API isteği baştan reddeder — aksi hâlde dizin hesabına yerel parola konabilir ve kişi AD'de kapatılsa bile giriş yapmaya devam edebilirdi. Her senkron çalıştırması açtığı, rolünü değiştirdiği ve kapattığı hesapları **adıyla** denetim kaydına yazar; gece çalışan bir senkrondan sonra kimin erişim kazandığını görmek için kullanıcı listesini elle karşılaştırmak gerekmez. Ayrılanları pasife alma işlemi, tek çalıştırmada senkronize çalışanların %30'undan fazlası eksikse otomatik durur. Kuru çalıştırma (önizleme), saatlik/günlük zamanlama ve bağlantı testi arayüzde: **Entegrasyonlar → Dizin**.

### 🧾 Sistem geneli denetim kaydı
Cihaz, kullanıcı, belge, zimmet, giriş, ayar ve dahasını kapsayan; append-only denetim tablosunu eski alan geçmişleriyle birleştiren birleşik, filtrelenebilir zaman çizelgesi. Kaynağa, aktöre ve tarihe göre arama; sırlar saklanmadan önce maskelenir.

### ⏳ Ürün yaşam döngüsü (EOL)
EOL süreleri üç katmanda çözülür — **cihaz bazlı override → katalog modeli → kategori varsayılanı**. Ayarlar'dan kategori varsayılanını belirleyin, belirli bir katalog modeline kendi yaşam süresini verin (ör. **Apple MacBook'lar 5 yıl**, diğer laptoplar 4 yılda kalır) ya da tek bir cihazı override edin — veya bir kategori için (aksesuarlar) EOL takibini kapatın. Her cihaz EOL tarihini ve "EOL yakın" / gecikmiş işaretlerini gösterir. Aynı yaşam süresi **doğrusal amortismanı** da besler: alış maliyeti (ve opsiyonel hurda değeri) girin; her cihaz güncel **defter değerini** gösterir — **Amortisman / Defter Değeri** raporundan dışa aktarılır.

### 📦 Fiziksel sayım
Bir sayım oturumu açın ve **giriş yapmış herhangi bir cihazdan** tarayın — PC'de başlayın, telefon kameranızla barkod/QR taramaya devam edin. Oturumu kapatınca canlı envanterle mutabakat: bulundu / eksik / bilinmeyen, CSV dışa aktarımıyla.

### 📥 Excel / CSV taşıma
Şablonu indirin, mevcut zimmet tablonuzla doldurun, yükleyin — kuru çalıştırma (dry-run) önizlemesi tam olarak neyin oluşturulacağını gösterir; sonra tek işlemde personeli, katalog kayıtlarını, cihazları (sıralı etiketler) ve her personel için tam geçmişli bir zimmeti otomatik oluşturur.



### 🌍 Çok dilli arayüz
12 dil (EN, TR, DE, FR, ES, IT, PT, NL, PL, RU, AR, JA). Karşılama ekranında seçin, Ayarlar'dan dilediğiniz zaman değiştirin; çevrilmemiş metinler İngilizce'ye düşer.

</td>
</tr>
</table>

> 🚀 **İlk çalıştırma sihirbazı** şirket adınızı, logonuzu ve Owner hesabınızı ayarlar; marka arayüze ve her yazdırılan tutanağa yansır.
> 🧪 **Demo veri seti** — Docker Compose’ta Postgres varsayılan olarak host’a açılmaz; seed’i **API container içinde** çalıştırın:
> `docker compose exec api npm run seed:all -- --reset` (personel, altyapı, sağlayıcılar ve talepler). Ölçek: `SEED_EMPLOYEES=200`. Demo IT/Portal şifresi: `Demo123!`.

---

## 🧩 Modüller

Kenar menü, özellik setiyle bire bir eşleşir; üstünde her ekranda duran bir **AI asistanı** (⌘/Ctrl+J) vardır:

| Modül | Ne yapar |
|---|---|
| **Çalışan portalı** | Talep oluşturma, bekleyen onayları izleme, dosya paylaşımı, bildirimler ve değerlendirme |
| **AI Asistanı** | Envanter üzerinde doğal dil sorguları — yüzen başlatıcı (⌘/Ctrl+J), sağlayıcıdan bağımsız, korumalı salt-okunur. Varsayılan kapalı (Entegrasyonlar → AI) |
| **Panel** | KPI'lar, dikkat gerektirenler (lisans, düşük stok, EOL), cihaz dağılımı, son hareketler |
| **Donanım** | Tam cihaz envanteri — QR kodlar, toplu işlemler, maliyet/garanti, yaşam döngüsü, global arama |
| **Ağ & Sunucu** | Altyapı envanteri + bağımlılık topolojisi + kabinetler (lokasyon/sorumlu, kişisel zimmet değil) |
| **Ürün Kataloğu** | Onaylı marka/model (**model-bazlı EOL yaşam döngüsü** ile), kategori, lokasyon, departman, özellik seçenekleri & **Firmalar** (kendi antetli tüzel kişilikler) |
| **Yazılım & Lisanslar** | Koltuk havuzları, atomik al/bırak, süre uyarıları, lisans bazlı sahip dışa aktarımı |
| **Hatlar** | SIM/telefon numarası envanteri ve atama geçmişi |
| **Tedarikçi & Sözleşmeler** | Tedarikçi rehberi + yenileme takipli ticari sözleşmeler ve belgeler |
| **Sarf Malzemeleri** | Düşük stok uyarılı stok hareketleri |
| **Personel** | Rehber, kişi bazlı detay (cihaz/lisans/hat/altyapı), işe alım & çıkış |
| **Zimmet İçe Aktarım** | Geçmiş zimmet PDF'lerini toplu olarak profillere dağıtır — otomatik ayırma, isim eşleştirme, onaydan önce inceleme, taramalar için isteğe bağlı OCR |
| **Organizasyon** | Departman → takım → üye topoloji şeması; yönetici/lead ata, kişileri taşı, helpdesk eskalasyonu |
| **Zimmet İşlemleri** | Atomik zimmet sepeti + yazdırılabilir/PDF tutanaklar |
| **Bakım & Onarım** | Servise gönder / iade / hurda, belge ekleriyle |
| **Sayım** | Kamera taramalı fiziksel sayım oturumları ve mutabakat |
| **Raporlar** | 22 hazır rapor + oluşturucu (kaynak × sütun × filtre), **firma kapsam seçici**, CSV / antetli yazdırma |
| **Denetim Kaydı** | Birleşik, filtrelenebilir hareket zaman çizelgesi (Owner/Admin) |
| **BT Kullanıcıları** | RBAC kullanıcı yönetimi + **özel izin grupları** (kısıtlanabilir, granular `resource:action` matrisi) — oluştur, rol, pasifleştir/aktifleştir, sil (kayıtlı) |
| **Servis Masası** | Kayıtlar & talepler — Etki×Aciliyet önceliği, SLA sayaçları, iş akışı editörü + otomatik kapatma, hazır yanıtlar, CSAT, üç seviyeli not görünürlüğü, VIP talep sahipleri, çift yönlü e-postadan kayıt açma (IMAP, parola veya OAuth2) |
| **Onaylar** | Çok adımlı talep onayları (yönetici → BT → son onay); vekâlet, hatırlatma ve eskalasyon — onaycılar talep sahibinin göremediği dahili iş kaydını görür |
| **Problemler** | Kök neden / geçici çözüm takipli problem kayıtları, ilişkili incident bağlantılarıyla |
| **Değişiklikler** | Risk, onay, planlanan pencere ve geri alma planı ile değişiklik talepleri |
| **Bilgi Bankası** | BT'nin yazdığı makaleler; personel yayımlanmış olanları self-service okur (portal yönlendirme) |

---

## 📱 Mobil uyumlu

Uygulamanın tamamı duyarlıdır — ayrı bir mobil build yok:

- **Alt navigasyon çubuğu** ve ortada **QR-tarama** düğmesi olan daraltılabilir kenar menü.
- Sayım ve hızlı cihaz sorgulaması için **kamerayla** barkod/QR tarama (yerleşik ZXing yapısı).
- **PC'de başla, telefonda devam et**: masaüstünde bir sayım oturumu açın, giriş yapmış herhangi bir cihazdan taramaya devam edin.
- Ana ekrana eklendiğinde iyi davranması için viewport-fit, theme-color ve web-app meta etiketleri.

---

## 🧰 Teknoloji

| Katman | Teknoloji |
|---|---|
| **Çalışma zamanı** | Node.js ≥ 22.13, Express 5 |
| **Veritabanı** | PostgreSQL 16 — idempotent `schema.sql` + izlenen sürümlü migration'lar, açılışta uygulanır |
| **Kimlik doğrulama** | JWT (HS256, algoritma sabitlenmiş) + bcrypt (maliyet 12), her istekte yeniden denetlenen rol middleware'i |
| **Arayüz** | Backend'in sunduğu vanilla JS SPA — **build adımı yok**, ekran başına modüllere bölünmüş |
| **PDF / etiketler** | PDFKit + QR kodlar, özel zimmet şablonları, Code 128 barkodlar |
| **PDF okuma** | Zimmet içe aktarımı için pdf.js (metin + sayfa görüntüsü) ve pdf-lib (ayırma); taramaların cihaz üzerinde OCR'ı için Tesseract.js |
| **Tarama** | Yerleşik ZXing tarayıcı yapısı (kamera QR/barkod) |
| **Paketleme** | Docker + Docker Compose |

---

## 🚀 Hızlı başlangıç — Docker Compose

Her şey otomatik: veritabanı konteyneri oluşturulur, şema + migration'lar uygulanır ve ilk yönetici (Owner) hesabı tanımlanır.

```bash
git clone https://github.com/<siz>/itacm.git
cd itacm

npm install
npm run setup          # güçlü sırlarla .env üretir (ya da .env.example kopyalayın)

docker compose up -d
docker compose logs api   # ilk çalıştırma Owner bilgileri burada yazdırılır
```

Ardından **http://localhost:8000** adresini açın — ilk ziyarette şirket adı/logo, zimmet tasarımı ve dil seçimi ile **Owner** hesabını oluşturan karşılama sihirbazı gelir.

> [!TIP]
> `ADMIN_PASSWORD` boş bırakılırsa güçlü rastgele bir parola üretilip API loglarında **bir kez** yazdırılır. İlk girişten sonra değiştirin.

Elle yapılandırmayı mı tercih edersiniz? `.env.example` dosyasını `.env` olarak kopyalayın, en azından `JWT_SECRET` ayarlayın (`openssl rand -hex 32`), sonra `docker compose up -d`.

---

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

Sürümler etiketlenir (`v1.1.0`, …) ve [Releases](https://github.com/enesyaks/ITACM/releases) altında listelenir; nelerin değiştiği için [`CHANGELOG.md`](CHANGELOG.md) dosyasına bakın. Şema migration'ları açılışta otomatik çalıştığından güncelleme sadece çek-ve-yeniden başlat kadar basittir:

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

# MFA'yı da temizle — authenticator'ını kaybeden Owner için (ilk girişte yeniden kaydeder)
docker compose exec api npm run reset-password -- owner@example.com --clear-mfa

# üretilen yerine belirli bir parola koy
docker compose exec api npm run reset-password -- owner@example.com --password 'NewStrongPass123'
```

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

---

## 🗂 Proje yapısı

```
├── server.js                  Node/Docker giriş noktası (açılışta migrate eder)
├── public/                    Dahili web arayüzü (vanilla JS SPA, build adımı yok)
│   ├── index.html             Uygulama kabuğu + onboarding/giriş
│   ├── css/app.css
│   └── js/
│       ├── api.js  i18n.js  ui.js  money.js  barcode.js  mobile-shell.js
│       └── views/             Ekran başına bir modül (dashboard, assets, network,
│                              providers, audit, onboarding, stockcount, …)
├── src/
│   ├── app.js                 Express app, gövde limitleri, denetim middleware'i, rota bağlama
│   ├── config/                Ortam değişkeni ayrıştırma
│   ├── middleware/            Bearer auth + rol geçidi, hata yönetimi
│   ├── routes/                İnce controller'lar (assets, providers, contracts, audit, …)
│   ├── utils/                 PDF build/read/split/OCR, uploadGuard, contentDisposition, permissions
│   ├── services/              Backend'den bağımsız servis cephesi
│   └── providers/postgres/    JWT auth + PostgreSQL
│       ├── schema.sql         Idempotent temel şema
│       ├── migrations/        İzlenen sürümlü migration'lar (schema_migrations)
│       ├── migrate.js         schema.sql + bekleyen migration'ları uygular
│       └── *Service.js        assets, employees, providers, audit, offboard, onboarding, …
├── scripts/                   setup · seed-all · seed-demo · seed-infra · seed-providers · backup · restore
├── docker-compose.yml         Kendi sunucunuzda yığın (API + Postgres)
├── Dockerfile · docker-entrypoint.sh
└── .env.example               Tamamı belgeli yapılandırma şablonu
```

---

## 🧑‍💻 Geliştirme

```bash
npm install
npm run setup      # ya da .env'i elle yazın
npm run dev        # otomatik yeniden başlayan yerel sunucu
npm run lint       # sözdizimi kontrolü (server + tüm src/scripts)
npm run migrate    # şema + bekleyen migration'ları elle uygula (opsiyonel)

npm test           # birim testleri — saf, veritabanı gerekmez
npm run test:db    # entegrasyon testleri — Docker'da tek kullanımlık bir Postgres
                   # başlatır, kendi geçici veritabanını kurar, sonra siler.
                   # Kendi stack'ine ve verine dokunmaz.

# Demo veri (API container içinde — host’ta `npm run seed:*` için DB portunu açmanız gerekir)
docker compose exec api npm run seed:all -- --reset              # ~100 personel + org şeması + infra + tedarikçi
docker compose exec -e SEED_EMPLOYEES=100 api npm run seed:demo -- --reset
docker compose exec api npm run seed:infra                       # ağ/sunucu cihazları + topoloji
docker compose exec api npm run seed:providers                   # tedarikçi + sözleşmeler
docker compose exec api npm run seed:tickets                     # servis masası talepleri
```

---

## 📜 Lisans

[MIT](LICENSE) lisansı altında yayımlanmıştır.

<div align="center">
<br />
<sub><a href="https://github.com/enesyakisik">Enes Yakışık</a> tarafından ❤️ ile yapıldı · ITACM işinize yararsa bir ⭐ vermeyi düşünün</sub>
</div>
