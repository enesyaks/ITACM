<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · BT varlık yönetimi ve servis masası

ITACM, kurumların kendi sunucularında çalıştırabileceği açık kaynaklı bir BT yönetim uygulamasıdır. Cihaz envanterini, çalışan zimmetlerini ve destek taleplerini birbirine bağlar. BT ekipleri bir cihazın kimde olduğunu, geçmiş arızalarını ve onarım maliyetlerini aynı kayıtta görebilir.

[![v1.24.0](https://img.shields.io/badge/release-v1.24.0D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.24.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/dil-12-26375D?style=flat-square)](public/js/i18n.js)

[**English**](README.md) &nbsp; • &nbsp; [Özellikler](#özellikler) &nbsp; • &nbsp; [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) &nbsp; • &nbsp; [Sürümler](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Web sitesi](https://itacm.site/)

[![Demo verileriyle ITACM tanıtımı](docs/media/tour-tr.webp)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

</div>

## Özellikler

| Modül | Ne işe yarar? |
| --- | --- |
| **Envanter** | Cihazları, yazılım lisanslarını, mobil hatları ve sarf malzemelerini takip eder. Barkodla stok sayımını ve ağ bağlantılarının harita üzerinde görüntülenmesini destekler. |
| **Satın alma ve mal kabulü** | Donanım modülünde teklifleri karşılaştırabilir, onay isteyebilir ve sipariş oluşturabilirsiniz. Seri numaralarını barkodla okutarak veya her satıra bir seri numarası girerek tek seferde 100 cihaza kadar teslim alabilirsiniz. Her cihaza ayrı envanter numarası verilir. Kısmi teslimatta kalan adet siparişte görünür. |
| **Lisans doğrulama** | Çalışanlara veya yöneticilerine hangi yazılım lisanslarına hâlâ ihtiyaç duyduklarını sorabilirsiniz. Seçtiğiniz ekipler ve departmanlar için tek seferlik veya tekrarlanan kampanyalar düzenleyebilirsiniz. |
| **Zimmet yönetimi** | Çalışan adına cihaz rezervasyonu yapabilir, geçici zimmetleri takip edebilir ve süre uzatma taleplerini değerlendirebilirsiniz. Şirkete özel PDF belgeleri, dijital onay ve periyodik zimmet doğrulaması sunar. |
| **Çalışan portalı** | Çalışanlar üzerlerindeki ekipmanı görebilir, teslimleri onaylayabilir, kayıp veya hasar bildirebilir ve destek taleplerini takip edebilir. |
| **Servis masası** | Portal ve e-posta taleplerini ilgili cihazlarla eşleştirir. Ekipler görev dağılımını, onayları ve hizmet süresi hedeflerini takip edebilir. |
| **Bakım ve onarım** | Servise gönderilen cihazların arıza, garanti, maliyet ve teslim bilgilerini saklar. |
| **İK ve organizasyon** | Şirket, departman ve yönetici ilişkilerini tanımlar. İşe girişte ekipman hazırlığını, işten ayrılışta iadeleri ve görev devrini destekler. |
| **Tedarikçiler ve sözleşmeler** | Tedarikçileri ve sözleşme tarihlerini takip eder. Yenileme bütçesiyle planlanan ve gerçekleşen tutarları karşılaştırır. |
| **Raporlama ve otomasyon** | Özelleştirilebilir raporlar, etkinlik türlerini seçebileceğiniz bir BT takvimi ve belirlenen koşullarda bildirim, e-posta veya destek talebi oluşturan kurallar sunar. |
| **Güvenlik ve sistem yönetimi** | Rol bazlı erişimi, oturumları ve çok faktörlü doğrulamayı yönetir. Denetim kayıtlarını, sistem sağlığını ve yedekleri izlemeyi sağlar. |

**Entegrasyonlar** · AD/LDAP, Microsoft Entra ID, Microsoft 365 lisans raporları, SMTP, IMAP ve S3 uyumlu depolama (MinIO dahil).

**Arayüz** · 12 dil, koyu tema, mobil tarayıcı desteği ve telefon kamerasıyla barkod tarama.

## Uygulamadan ekranlar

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

[Geçici zimmet](docs/screenshots/tr/loan-request.png) · [Yenileme planı](docs/screenshots/tr/renewal-plan.png) · [Bütçe raporu](docs/screenshots/tr/budget-summary.png)

</details>

## Başlarken

ITACM, Docker Compose ile çalışan bir Node.js uygulaması ve PostgreSQL veritabanından oluşur. Kullanıcılar web tarayıcısıyla bağlanır.

- [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) · İlk kurulum ve çalışma alanı oluşturma
- [İşletim rehberi](docs/operations.tr.md) · Güncelleme, taşıma ve API
- [Depolama ve yedekleme](docs/storage.tr.md) · Yedekleme seçenekleri ve geri yükleme
- [Microsoft Entra ID](docs/ENTRA.tr.md) · Oturum açma ve dizin eşitleme

[Değişiklikler](CHANGELOG.md) · [Katkıda bulunma](CONTRIBUTING.md) · [Güvenlik politikası](SECURITY.md) · [MIT lisansı](LICENSE)

## Güvenlik

ITACM derinlemesine savunma ilkesiyle geliştirilmiştir. Kimlik doğrulama; imza algoritması sabitlenmiş JWT, bcrypt parola özeti ve Owner hesabı için zorunlu TOTP MFA kullanır ve hesap bazlı brute-force kilidi içerir. Erişim, rol ve izin tabanlı yetkilendirme ile yönetilir; yetki yükseltmeyi engelleyen korumalar ve yol kısıtlı Portal/İK hesapları vardır. Dışa giden istekler (webhook, SMTP, dizin ve yapay zeka entegrasyonları) SSRF'ye karşı korunur, yüklenen dosyalar içerik türüne göre doğrulanıp ClamAV ile taranır ve isteğe bağlı yapay zeka sorgu özelliği salt-okunur, sütunları kısıtlı bir sanal alanda çalışır. Sırlar disk üzerinde şifreli tutulur ve yanıtlar sıkı bir Content-Security-Policy ve ilgili sertleştirme başlıklarıyla döner.

Bir güvenlik açığı bildirmek için [Güvenlik politikası](SECURITY.md) belgesine bakın.

## Dosya taraması ve Servis Masası izinleri

Docker Compose, ClamAV hizmetini ve imza verileri için kalıcı diski otomatik kurar. Güncelleme sırasında ek bellek gerekir. Node doğrudan çalışıyorsa ClamD adresini `CLAMAV_HOST` ve `CLAMAV_PORT` ile ayarlayın (varsayılan `127.0.0.1:3310`). [ClamD bağlantısını](https://docs.clamav.net/manual/Usage/ClamdProtocol.html) yalnız güvenilir iç ağda tutun. Kurulum sonrası imza güncellemelerini ve hizmet durumunu `docker compose logs clamav` ile kontrol edin.

PDF, PNG, JPEG ve WebP belge yüklemeleri (8 MiB sınırı) ve raster logolar kayıttan önce taranır. SVG logo kabul edilmez. Tarayıcı başlatılırken, meşgulken veya 15 saniye içinde sonuç vermediğinde yükleme 503 ile durur. Gelen e-posta yanıtında taranamayan ek atlanır, mesaj korunur. Eski dosyalar yeniden taranmaz. [Antivirüs tek başına tam koruma sağlamaz](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

Owner, Helpdesk sistem grubunun izin matrisinde `ticket:report`, `ticket:configure` ve `ticket:workload` izinlerini ayrı ayrı yönetir. Özel grubu olmayan Helpdesk hesapları bu üç izni sistem grubundan alır. Özel gruplar kendi matrisini kullanır. `ticket:manage` bu izinleri otomatik vermez. Güncelleme öncesi verilmiş açık izinler korunur. Ekip iş yükünü görmesi gereken özel gruplar için workload iznini açın.
