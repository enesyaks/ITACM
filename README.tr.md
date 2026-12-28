<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · BT varlık yönetimi ve servis masası

ITACM, BT ekipleri için kendi sunucunuzda çalışan açık kaynaklı bir uygulamadır. Cihazları, zimmetleri, lisansları, satın almaları ve destek taleplerini tek yerde tutar; bir cihazın kimde olduğunu, hangi arızaları yaşadığını ve kaça mal olduğunu görürsünüz.

[![v1.24.0](https://img.shields.io/badge/release-v1.24.0-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.24.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/dil-12-26375D?style=flat-square)](public/js/i18n.js)

[**English**](README.md) &nbsp;•&nbsp; [Modüller](#modüller) &nbsp;•&nbsp; [Kurulum](#kurulum) &nbsp;•&nbsp; [Rehberler](#rehberler) &nbsp;•&nbsp; [Sürümler](https://github.com/enesyaks/ITACM/releases) &nbsp;•&nbsp; [Web sitesi](https://itacm.site/)

[![Demo verileriyle ITACM tanıtımı](docs/media/tour-tr.webp)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

</div>

## Modüller

| Bölüm | Modüller |
| --- | --- |
| **Varlıklar** | [Envanter](#envanter) · [Satın alma ve bütçe](#satın-alma-ve-bütçe) · [Bakım ve veri imhası](#bakım-ve-veri-imhası) · [Tedarikçiler ve sözleşmeler](#tedarikçiler-ve-sözleşmeler) |
| **Kişiler** | [Zimmet ve doğrulama](#zimmet-ve-doğrulama) · [Çalışan portalı](#çalışan-portalı) · [Şirketler ve çalışanlar](#şirketler-ve-çalışanlar) |
| **Destek** | [Servis masası](#servis-masası) |
| **Yönetim** | [Raporlar ve takvim](#raporlar-ve-takvim) · [Otomasyon ve asistan](#otomasyon-ve-asistan) · [Yetkiler ve sistem sağlığı](#yetkiler-ve-sistem-sağlığı) |

### Envanter

Cihazlar, yazılım lisansları, mobil hatlar ve sarf malzemeleri aynı envanterde durur.

<p align="center">
  <a href="docs/screenshots/tr/assets.png"><img src="docs/screenshots/tr/assets.png" width="400" alt="Donanım envanteri: durum, konum ve zimmet bilgisiyle cihaz listesi"></a>
  <a href="docs/screenshots/tr/topology.png"><img src="docs/screenshots/tr/topology.png" width="400" alt="Ağ topolojisi: cihazlar arasındaki bağlantılar"></a>
</p>

- **Cihaz profili** garanti, defter değeri, talep ve onarım bilgilerini bir arada gösterir.
- **Barkod** ile stok sayın, etiket yazdırın.
- **Ağ** topolojisini ve kabin yerleşimini görün.
- **Telefon:** Envantere [telefondan](docs/screenshots/tr/assets-phone.png) da bakın.

### Zimmet ve doğrulama

Birden fazla cihazı tek işlemde zimmetleyin, şirketinizin şablonuyla PDF tutanak alın. [İade ve imza sayfası](docs/screenshots/tr/receipt2.png) da belgeye eklenebilir.

<p align="center">
  <a href="public/media/tour/tr/handover.webp"><img src="public/media/tour/tr/handover.webp" width="560" alt="Zimmet ekranı: çalışan seçimi ve zimmet sepeti"></a>
  <a href="docs/screenshots/tr/receipt.png"><img src="docs/screenshots/tr/receipt.png" width="230" alt="PDF zimmet belgesi"></a>
</p>

- **Çevrimiçi onay:** Çalışan her cihazı ayrı ayrı onaylar ya da itiraz eder.
- **Geçici kullanım:** İade tarihi belirleyin, [ortak ekipmanı rezerve edin](docs/screenshots/tr/reservations.png), [süre uzatma taleplerini](docs/screenshots/tr/loan-review.png) değerlendirin.
- **Ekipman doğrulama:** Çalışanlardan üzerlerindeki ekipmanı doğrulamalarını isteyin.
- **Lisans doğrulama:** Hangi yazılımlara hâlâ ihtiyaç olduğunu çalışanlara ya da yöneticilerine sorun.
- Doğrulamayı seçtiğiniz kişi veya departmanlar için bir kez ya da düzenli aralıklarla yapın.

### Çalışan portalı

Çalışanlar ekipmanlarını görür, teslimleri onaylar, süre uzatma ister, kayıp veya hasar bildirir ve taleplerini takip eder.

<p align="center">
  <a href="docs/screenshots/tr/loan-request.png"><img src="docs/screenshots/tr/loan-request.png" width="820" alt="Çalışanın geçici zimmet için süre uzatma isteği"></a>
</p>

### Servis masası

Talepler portaldan veya e-postayla açılır ve ilgili cihaza bağlanabilir.

<p align="center">
  <a href="docs/screenshots/tr/board.png"><img src="docs/screenshots/tr/board.png" width="620" alt="Servis masası panosu"></a>
  <a href="docs/screenshots/tr/tickets-phone.png"><img src="docs/screenshots/tr/tickets-phone.png" width="179" alt="Telefonda servis masası"></a>
</p>

- **Akış:** Hizmet süresi hedefleri, onay adımları, atama kuralları ve talep şablonları tanımlayın.
- **Düzen:** Yinelenen talepleri bağlayın, puan toplayın.
- **Kayıtlar:** Problem, değişiklik ve bilgi bankası kayıtlarını yönetin.

### Satın alma ve bütçe

Teklifleri karşılaştırın, onayları departmana ve tutara göre yönlendirin, siparişleri kaydedin.

<p align="center">
  <a href="docs/screenshots/tr/budget-summary.png"><img src="docs/screenshots/tr/budget-summary.png" width="820" alt="Satın alma sayfasında departman bütçeleri ve kalan tutarlar"></a>
</p>

- **Teslim alma:** Seri numarasıyla tek seferde 100 cihaza kadar; kısmi teslimat da desteklenir.
- **Bütçe:** Departmana yıllık bütçe tanımlayın. Kalan tutar teklifte, onayda ve siparişte görünür; aşımda uyarı çıkar, sipariş durmaz.
- **Yenileme:** Donanım ile Ağ ve Sunucu listelerinde ömrü dolan cihazları süzün, seçip satın almaya ekleyin. [Yenilenecek cihazları görün](docs/screenshots/tr/renewal-plan.png).
- **Eski cihazlar:** Yenisi teslim alınınca siparişin altından yenisini zimmetleyin, eskisini geri alın, ardından verisini imha edin veya cihazı satın.

### Bakım ve veri imhası

Arızaları, onarım maliyetlerini ve dönüş tarihlerini kaydedin.

<p align="center">
  <a href="public/media/tour/tr/maintenance.webp"><img src="public/media/tour/tr/maintenance.webp" width="380" alt="Servisteki cihazlar ve onarım maliyetleri"></a>
  <a href="docs/screenshots/tr/disposal.png"><img src="docs/screenshots/tr/disposal.png" width="420" alt="Veri imhası için onaya gönderme"></a>
</p>

- **Veri imhası:** Onay isteyin, kanıt ekleyin, ikinci bir kişiye doğrulatın ve PDF kaydını indirin.

### Şirketler ve çalışanlar

Şirketleri, departmanları ve yönetici ilişkilerini tanımlayın.

<p align="center">
  <a href="public/media/tour/tr/employees.webp"><img src="public/media/tour/tr/employees.webp" width="620" alt="Çalışan dizini ve zimmetli cihaz sayıları"></a>
</p>

- **Birden fazla şirket:** Bir grup, her biri kendi logosu ve zimmet koşullarıyla şirketlerini tek kurulumda tutabilir.
- **İşe giriş ve ayrılış:** Girişte ekipman hazırlayın, ayrılışta iade ve devirleri planlayın.

### Tedarikçiler ve sözleşmeler

Tedarikçi kişilerini, [sözleşme belgelerini](docs/screenshots/tr/providers.png) ve bitiş tarihlerini tutun.

<p align="center">
  <a href="public/media/tour/tr/providers.webp"><img src="public/media/tour/tr/providers.webp" width="620" alt="Tedarikçiler ve sözleşmeler"></a>
</p>

### Raporlar ve takvim

[Kendi raporlarınızı oluşturun](docs/screenshots/tr/builder.png), maliyetleri ve hizmet düzeyini yönetici panelinde görün.

<p align="center">
  <a href="public/media/tour/tr/dashboard.webp"><img src="public/media/tour/tr/dashboard.webp" width="400" alt="Panel özeti"></a>
  <a href="public/media/tour/tr/reports.webp"><img src="public/media/tour/tr/reports.webp" width="400" alt="Hazır raporlar"></a>
</p>

- **Zamanlanmış özet:** PDF veya Excel özetlerini zamanlayın.
- **BT takvimi:** Yaklaşan tarihleri gösterir ve ICS olarak dışa aktarılır.

### Otomasyon ve asistan

- **Kurallar:** Koşul oluştuğunda Owner hesaplarına e-posta gönderen veya talep açan kurallar tanımlayın.
- **Yapay zekâ asistanı (isteğe bağlı):** Yerel Ollama modeliyle ya da harici bir sağlayıcıyla verileriniz hakkındaki soruları yanıtlar. Varsayılan olarak kapalıdır.

### Yetkiler ve sistem sağlığı

Rolleri ve izin gruplarını, açık oturumları, güvenilir ağları ve çok faktörlü doğrulamayı yönetin.

<p align="center">
  <a href="public/media/tour/tr/users.webp"><img src="public/media/tour/tr/users.webp" width="530" alt="Roller ve izin grupları"></a>
  <a href="docs/screenshots/tr/storage.png"><img src="docs/screenshots/tr/storage.png" width="270" alt="Sistem sağlığı ve depolama"></a>
</p>

- **İzleme:** Denetim kaydı, entegrasyon hataları, depolama kullanımı ve yedekler.

### Entegrasyonlar ve arayüz

**Entegrasyonlar:** Active Directory/LDAP, Microsoft Entra ID, OpenID Connect ile giriş, Microsoft 365 lisans sayıları, SMTP ve IMAP (OAuth ile Microsoft ve Google posta kutuları dahil), webhook, Amazon S3 ve MinIO.

**Arayüz:** 12 dil, koyu tema, telefona uygun görünüm ve kamerayla barkod okuma.

## Kurulum

ITACM, Docker Compose ile çalışır. Compose üç hizmet başlatır: uygulama, PostgreSQL ve ClamAV virüs tarayıcısı. Adım adım anlatım için [görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) hazır.

**1. İndirin ve başlatın**

Ubuntu 24.04: Git kurulu yeni bir sunucuda kurulum betiği, eksik paketleri size sorarak kurar.

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

Diğer sistemler: Git, Compose içeren Docker ve kurulum sihirbazı için Node.js 22.13 veya üstü gerekir.

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
docker compose up -d
```

Sihirbazda HTTPS seçtiyseniz ITACM'i sihirbazın yazdığı komutla başlatın.

**2. Adresi açın**

Terminalde yazan adrese gidin; varsayılan adres `http://localhost:8000`.

**3. Kurulum anahtarını girin**

İlk açılış ekranı özel bir kurulum anahtarı ister. Anahtarı sunucuda okuyun:

```bash
docker compose exec api node scripts/setup-key.js
```

> [!NOTE]
> ClamAV ilk açılışta virüs imzalarını indirir. Hazır olana kadar dosya yüklemeleri reddedilir. Durumu `docker compose logs clamav` ile izleyin.

<details>
<summary><b>Node.js olmadan kurulum ve ClamAV gereksinimleri</b></summary>

- **Node.js yoksa** `.env.example` dosyasını `.env` olarak kopyalayın, `POSTGRES_PASSWORD` ve `JWT_SECRET` değerlerini girin, ardından Compose'u başlatın.
- **Bellek:** Tarayıcı için ek bellek ayırın.
- **ARM sunucular:** Compose dosyası `linux/amd64` ClamAV imajını kullanır; ARM'de emülasyon gerekir.
- **Compose olmadan:** `CLAMAV_HOST` ve `CLAMAV_PORT` ile özel ağdaki bir ClamAV hizmetini gösterin.

</details>

## Rehberler

| Rehber | İçeriği |
| --- | --- |
| [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) | Adım adım kurulum |
| [İşletim rehberi](docs/operations.tr.md) | Sunucu, ayarlar, API ve güncelleme. Güncellemeden önce yedek alın. |
| [Depolama ve yedekleme](docs/storage.tr.md) | Zamanlanmış yedekler, NAS, S3 ve MinIO |
| [Microsoft Entra ID](docs/ENTRA.tr.md) | Oturum açma ve dizin eşitleme |
| [Değişiklikler](CHANGELOG.md) | Sürüm notları, İngilizce |

## Güvenlik

- Owner hesaplarında çok faktörlü doğrulama zorunludur. Art arda başarısız girişler hesabı geçici olarak kilitler.
- Parolalar bcrypt özeti olarak saklanır. Kaydedilen e-posta, dizin ve yapay zekâ sağlayıcısı kimlik bilgileri veritabanında şifrelenir.
- Belgeler PDF, PNG, JPEG veya WebP olabilir, en fazla 8 MiB. Kaydedilmeden önce türleri denetlenir ve ClamAV ile taranır.

> [!IMPORTANT]
> ITACM'i internete açmadan önce HTTPS kullanın; veritabanını ve ClamAV'ı özel ağda tutun.

Güvenlik açıklarını lütfen [güvenlik politikasında](SECURITY.md) anlatıldığı gibi özel olarak bildirin.

## Geliştirme

Sunucu Node.js ve Express kullanır. Arayüz, derleme adımı olmayan düz JavaScript'tir. Testler için Node.js 22.13 veya üstü, `test:db` için ayrıca Docker gerekir.

```bash
npm ci
npm run lint
npm test
npm run test:db
```

Değişiklik önermeden önce [CONTRIBUTING.md](CONTRIBUTING.md) dosyasını okuyun.

## Lisans

[MIT](LICENSE)
