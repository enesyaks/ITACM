<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · BT varlık yönetimi ve servis masası

ITACM, BT ekipleri için kendi sunucunuzda çalışan açık kaynaklı bir uygulamadır. Cihazları, zimmetleri, lisansları, satın almaları ve destek taleplerini tek yerde tutar; bir cihazın kimde olduğunu, hangi arızaları yaşadığını ve kaça mal olduğunu görürsünüz.

[![v1.24.0](https://img.shields.io/badge/release-v1.24.0-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.24.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/dil-12-26375D?style=flat-square)](public/js/i18n.js)

[**English**](README.md) &nbsp; • &nbsp; [Modüller](#modüller) &nbsp; • &nbsp; [Kurulum](#kurulum) &nbsp; • &nbsp; [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) &nbsp; • &nbsp; [Sürümler](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Web sitesi](https://itacm.site/)

[![Demo verileriyle ITACM tanıtımı](docs/media/tour-tr.webp)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

</div>

| **Envanter** | **Servis masası** |
| --- | --- |
| ![Donanım](docs/screenshots/tr/assets.png) | ![Talepler](docs/screenshots/tr/board.png) |
| **Ağ topolojisi** | **Sistem sağlığı ve depolama** |
| ![Topoloji](docs/screenshots/tr/topology.png) | ![Sistem sağlığı](docs/screenshots/tr/storage.png) |

<details>
<summary>İki sayfalık zimmet formunu, mobil görünümü ve diğer ekranları inceleyin</summary>

<p>
  <a href="docs/screenshots/tr/receipt.png"><img src="docs/screenshots/tr/receipt.png" width="29%" alt="Zimmet formunun ilk sayfası"></a>
  <a href="docs/screenshots/tr/receipt2.png"><img src="docs/screenshots/tr/receipt2.png" width="29%" alt="İade ve imza alanları"></a>
  <a href="docs/screenshots/tr/assets-phone.png"><img src="docs/screenshots/tr/assets-phone.png" width="19%" alt="Telefonda envanter"></a>
  <a href="docs/screenshots/tr/tickets-phone.png"><img src="docs/screenshots/tr/tickets-phone.png" width="19%" alt="Telefonda talepler"></a>
</p>

[Ağ topolojisi](docs/screenshots/tr/topology.png) · [Sözleşmeler](docs/screenshots/tr/providers.png) · [Rapor tasarımı](docs/screenshots/tr/builder.png) · [Barkod etiketleri](docs/screenshots/tr/labels.png)

[Geçici zimmet](docs/screenshots/tr/loan-request.png) · [Yenileme planı](docs/screenshots/tr/renewal-plan.png) · [Bütçe raporu](docs/screenshots/tr/budget-summary.png) · [Rezervasyonlar](docs/screenshots/tr/reservations.png) · [Veri imhası](docs/screenshots/tr/disposal.png)

</details>

## Modüller

| Modül | Neler yapabilirsiniz? |
| --- | --- |
| **Envanter** | Cihazları, yazılım lisanslarını, mobil hatları ve sarf malzemelerini takip edin. Barkodla stok sayın, etiket yazdırın, ağ topolojisini ve kabin yerleşimini görün. Cihaz profili garanti, defter değeri, talep ve onarım bilgilerini gösterir. |
| **Zimmet ve geçici kullanım** | Birden fazla cihazı tek işlemde zimmetleyin, şirketinizin şablonuyla PDF tutanak alın. Çalışan her cihazı çevrimiçi onaylar ya da itiraz eder. İade tarihi belirleyin, ortak ekipmanı rezerve edin, süre uzatma taleplerini değerlendirin. |
| **Zimmet ve lisans doğrulama** | Çalışanlardan üzerlerindeki ekipmanı doğrulamalarını isteyin. Hangi yazılımlara hâlâ ihtiyaç olduğunu onlara ya da yöneticilerine sorun. Doğrulamayı seçtiğiniz kişi veya departmanlar için bir kez ya da düzenli aralıklarla yapın. |
| **Satın alma ve yenileme bütçesi** | Teklifleri karşılaştırın, onayları departmana ve tutara göre yönlendirin, siparişleri kaydedin. Seri numarasıyla tek seferde 100 cihaza kadar teslim alın; kısmi teslimat da desteklenir. İsteğe bağlı yenileme bütçesi, departman bazında planlanan ve teslim alınan tutarı karşılaştırır. |
| **Bakım ve imha** | Arızaları, onarım maliyetlerini ve dönüş tarihlerini kaydedin. Veri imhası için onay isteyin, kanıt ekleyin, ikinci bir kişiye doğrulatın ve PDF kaydını indirin. |
| **Servis masası** | Portaldan veya e-postayla talep açın, talepleri cihazlara bağlayın. Hizmet süresi hedefleri, onay adımları, atama kuralları ve talep şablonları tanımlayın. Yinelenen talepleri bağlayın, puan toplayın; problem, değişiklik ve bilgi bankası kayıtlarını yönetin. |
| **Çalışan portalı** | Çalışanlar ekipmanlarını görür, teslimleri onaylar, süre uzatma ister, kayıp veya hasar bildirir ve taleplerini takip eder. |
| **İK ve organizasyon** | Şirketleri, departmanları ve yönetici ilişkilerini tanımlayın. Bir grup, her biri kendi logosu ve zimmet koşullarıyla birden fazla şirketi tek kurulumda tutabilir. İşe girişte ekipman hazırlayın, ayrılışta iade ve devirleri planlayın. |
| **Tedarikçiler ve sözleşmeler** | Tedarikçi kişilerini, sözleşme belgelerini ve bitiş tarihlerini tutun. |
| **Raporlar ve takvim** | Kendi raporlarınızı oluşturun, maliyetleri ve hizmet düzeyini yönetici panelinde görün, PDF veya Excel özetlerini zamanlayın. BT takvimi yaklaşan tarihleri gösterir ve ICS olarak dışa aktarılır. |
| **Otomasyon ve asistan** | Koşul oluştuğunda Owner hesaplarına e-posta gönderen veya talep açan kurallar tanımlayın. İsteğe bağlı yapay zekâ asistanı, yerel Ollama modeliyle ya da harici bir sağlayıcıyla verileriniz hakkındaki soruları yanıtlar. Varsayılan olarak kapalıdır. |
| **Yönetim** | Rolleri ve izin gruplarını, açık oturumları, güvenilir ağları ve çok faktörlü doğrulamayı yönetin. Denetim kaydını, entegrasyon hatalarını, depolama kullanımını ve yedekleri izleyin. |

**Entegrasyonlar:** Active Directory/LDAP, Microsoft Entra ID, OpenID Connect ile giriş, Microsoft 365 lisans sayıları, SMTP ve IMAP (OAuth ile Microsoft ve Google posta kutuları dahil), webhook, Amazon S3 ve MinIO.

**Arayüz:** 12 dil, koyu tema, telefona uygun görünüm ve kamerayla barkod okuma.

## Kurulum

ITACM, Docker Compose ile çalışır. Compose üç hizmet başlatır: uygulama, PostgreSQL ve ClamAV virüs tarayıcısı.

**Ubuntu 24.04.** Git kurulu yeni bir sunucuda kurulum betiği, eksik paketleri size sorarak kurar:

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

**Diğer sistemler.** Git, Compose içeren Docker ve kurulum sihirbazı için Node.js 22.13 veya üstü gerekir:

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
docker compose up -d
```

Sihirbazda HTTPS seçtiyseniz ITACM'i sihirbazın yazdığı komutla başlatın. Node.js yoksa `.env.example` dosyasını `.env` olarak kopyalayın, `POSTGRES_PASSWORD` ve `JWT_SECRET` değerlerini girin, ardından Compose'u başlatın.

Terminalde yazan adresi açın; varsayılan adres `http://localhost:8000`. İlk açılış ekranı özel bir kurulum anahtarı ister. Anahtarı sunucuda okuyun:

```bash
docker compose exec api node scripts/setup-key.js
```

**ClamAV gereksinimleri**

- Tarayıcı için ek bellek ayırın. İlk açılışta virüs imzalarını indirir; hazır olana kadar dosya yüklemeleri reddedilir. Durumu `docker compose logs clamav` ile izleyin.
- Compose dosyası `linux/amd64` ClamAV imajını kullanır; ARM sunucularda emülasyon gerekir.
- Uygulamayı Compose olmadan çalıştırıyorsanız `CLAMAV_HOST` ve `CLAMAV_PORT` ile özel ağdaki bir ClamAV hizmetini gösterin.

## Rehberler

- [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr): adım adım kurulum
- [İşletim rehberi](docs/operations.tr.md): sunucu, ayarlar ve API
- [Güncelleme](docs/operations.tr.md): önce yedek alın, sonra yeni sürüme geçin
- [Depolama ve yedekleme](docs/storage.tr.md): zamanlanmış yedekler, NAS, S3 ve MinIO
- [Microsoft Entra ID](docs/ENTRA.tr.md): oturum açma ve dizin eşitleme
- [Değişiklikler](CHANGELOG.md): sürüm notları, İngilizce

## Güvenlik

- Owner hesaplarında çok faktörlü doğrulama zorunludur. Art arda başarısız girişler hesabı geçici olarak kilitler.
- Parolalar bcrypt özeti olarak saklanır. Kaydedilen e-posta, dizin ve yapay zekâ sağlayıcısı kimlik bilgileri veritabanında şifrelenir.
- Belgeler PDF, PNG, JPEG veya WebP olabilir, en fazla 8 MiB. Kaydedilmeden önce türleri denetlenir ve ClamAV ile taranır.
- ITACM'i internete açmadan önce HTTPS kullanın; veritabanını ve ClamAV'ı özel ağda tutun.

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
