<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · BT varlık yönetimi ve servis masası

ITACM, şirketlerin cihazlarını, yazılım lisanslarını ve destek taleplerini kendi sunucularında yönetebildiği açık kaynaklı bir web uygulamasıdır. BT ekibi bir cihazın kimde olduğunu, hangi arızaları yaşadığını ve ne zaman yenilenmesi gerektiğini aynı kayıttan görebilir.

[![v1.23.1](https://img.shields.io/badge/release-v1.23.1-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.23.1)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/dil-12-26375D?style=flat-square)](public/js/i18n.js)

[**English**](README.md) &nbsp; • &nbsp; [Özellikler](#özellikler) &nbsp; • &nbsp; [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) &nbsp; • &nbsp; [Sürümler](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Web sitesi](https://itacm.site/)

[![Demo verileriyle ITACM tanıtımı](docs/media/tour-tr.webp)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

</div>

## Bir çalışanın ilk gününden cihazın iadesine

İK yeni bir çalışan için dizüstü bilgisayar ve monitör ister. BT cihazları ayırır, telefonla barkodlarını okutur ve dijital zimmet onayına gönderir. Çalışan bilgisayarı teslim alır ama monitör gelmez. Portalda bilgisayarı onaylar ve yalnızca monitöre itiraz eder. BT, eksik teslimatı ilgili destek talebinden takip eder.

Bilgisayar daha sonra servise giderse BT, onarım kaydına geçici bir cihaz bağlayabilir. Çalışan portalda iade tarihini görür ve gerekirse süre uzatma talebi gönderir. Çalışan işten ayrıldığında İK ve BT, iade edilecek cihazları takip eder. Ayrılan kişi yöneticiyse ekibinin kime bağlanacağını da planlayabilirler.

## Özellikler

| Alan | Neler yapabilirsiniz? |
| --- | --- |
| **Envanter ve zimmet** | Donanımı, mobil hatları, lisansları ve sarf malzemelerini takip edin. Barkodla sayım yapın, şirkete özel zimmet belgesi hazırlayın veya dijital onay alın. |
| **Çalışan portalı** | Çalışanlar kendi zimmetlerini görebilir, kayıp veya hasar bildirebilir ve destek taleplerinin durumunu izleyebilir. |
| **Servis masası** | Portal veya e-postadan gelen talepleri cihazlarla ilişkilendirin. Ekiplere atayın, onaya gönderin ve yanıt sürelerini takip edin. |
| **İK ve organizasyon** | Şirketleri, departmanları ve yönetici ilişkilerini tanımlayın. İşe giriş, işten ayrılma ve sorumluluk devrini planlayın. |
| **Satın alma ve bütçe** | Teklifleri karşılaştırın, kısmi teslimatları kaydedin ve sözleşmeleri takip edin. İsteğe bağlı yenileme bütçesinde seçtiğiniz yöneticilerle departman özetlerini paylaşın. |
| **Güvenlik ve işletim** | Rol bazlı izinleri, aktif oturumları ve çok faktörlü doğrulama durumunu inceleyin. Sistem sağlığını, depolamayı ve yedekleri yönetin. |

**Entegrasyonlar** · AD/LDAP ve Microsoft Entra ID ile kullanıcıları eşitleyin. Microsoft 365 lisans kullanımını inceleyin, SMTP ve IMAP ile e-posta akışlarını bağlayın. Yedekler için S3 veya MinIO kullanabilirsiniz.

**Mobil kullanım** · Tarayıcıdan barkod tarayabilir, cihaz bilgilerini açabilir ve seçtiğiniz cihazları zimmet sepetine ekleyebilirsiniz. Arayüz 12 dili ve koyu temayı destekler.

## Uygulamadan ekranlar

| **Süre uzatma talebi** | **BT onay ekranı** |
| --- | --- |
| ![Süre uzatma talebi](docs/screenshots/tr/loan-request.png) | ![BT onay ekranı](docs/screenshots/tr/loan-review.png) |
| **Yenileme planı** | **Plan ve gerçekleşen bütçe** |
| ![Yenileme planı](docs/screenshots/tr/renewal-plan.png) | ![Plan ve gerçekleşen bütçe](docs/screenshots/tr/budget-summary.png) |

**Zimmetlerim** ekranında geçici cihazı olan çalışanlar uzatma isteyebilir. BT ekibi talepleri **Donanım → Yaşam döngüsü → Geçici zimmetler** bölümünde değerlendirir.

**Yenileme bütçesi** isteğe bağlıdır. Owner hesabıyla şirket ayarlarından açıldığında BT yöneticileri **Plan ve gerçekleşen** sekmesinden departman bütçelerini paylaşabilir.

[Bütçe tanımlama ve yöneticiyle paylaşım](docs/screenshots/tr/budget-access.png) · [Mobil görünüm](docs/screenshots/tr/loan-extension.png) · [Rezervasyon](docs/screenshots/tr/reservations.png) · [Veri imha](docs/screenshots/tr/disposal.png)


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

</details>

## Başlarken

ITACM, Docker Compose ile çalışan bir Node.js uygulaması ve PostgreSQL veritabanından oluşur. Kullanıcılar web tarayıcısıyla bağlanır.

- [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) · İlk kurulum ve çalışma alanı oluşturma
- [İşletim rehberi](docs/operations.tr.md) · Güncelleme, taşıma ve API
- [Depolama ve yedekleme](docs/storage.tr.md) · Yedekleme seçenekleri ve geri yükleme
- [Microsoft Entra ID](docs/ENTRA.tr.md) · Oturum açma ve dizin eşitleme

[Değişiklikler](CHANGELOG.md) · [Katkıda bulunma](CONTRIBUTING.md) · [Güvenlik politikası](SECURITY.md) · [MIT lisansı](LICENSE)
