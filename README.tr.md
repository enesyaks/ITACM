<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

## Cihazı takip edin, zimmeti doğrulayın, talebi çözün.

BT ekipleri için kendi sunucunuzda çalışan envanter ve servis masası. Telefonla barkod okutun, her cihaz için ayrı onay alın ve onarım geçmişini cihaz kaydında tutun.

[![v1.23.1](https://img.shields.io/badge/release-v1.23.1-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.23.1)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/dil-12-26375D?style=flat-square)](public/js/i18n.js)

[**English**](README.md) &nbsp; • &nbsp; [Hızlı kurulum](#hızlı-kurulum) &nbsp; • &nbsp; [Görsel kurulum rehberi](https://enesyaks.github.io/ITACM/install-guide.html?lang=tr) &nbsp; • &nbsp; [Sürümler](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Web sitesi](https://itacm.site/)

[![Demo verileriyle ITACM tanıtımı](docs/media/tour-tr.webp)](https://enesyaks.github.io/ITACM/media/itacm-tr.mp4)

</div>

## v1.23.1 · Süre uzatma ve departman bütçeleri

**Geçici bilgisayarınıza bir hafta daha mı ihtiyacınız var?** **Zimmetlerim → Geçici zimmetler** ekranında yeni iade tarihini ve gerekçenizi girin. BT ekibi talebi **Donanım → Yaşam döngüsü → Geçici zimmetler** ekranında değerlendirir. Onaylandığında iade tarihi ve hatırlatmalar güncellenir. Ret durumunda eski tarih korunur ve ret gerekçesi kaydedilir. Her iki taraf da işlem geçmişini görebilir. E-posta için posta bağlantısı yapılandırılmalıdır.

### Bütçeyi planlama ve paylaşma

1. Owner hesabıyla şirket ayarlarından **Yenileme bütçesi** modülünü açın. Modül varsayılan olarak kapalıdır.
2. Owner veya kapsam kısıtı olmayan BT yöneticisi olarak **Plan ve gerçekleşen → Bütçe tanımla** bölümünde yıl, departman, para birimi ve tutarı belirleyin.
3. **Bütçeyi paylaş** ile aktif bir yöneticiye seçtiğiniz departmanın özetini görüntüleme yetkisi verin. Yönetici sayfayı yenileyerek modüle erişebilir. Satın alma ayrıntıları, Excel çıktısı ve erişim yönetimi bütçe yöneticilerinde kalır.

**Tutarlar nasıl hesaplanıyor?** Rapor tüm satın alımları sipariş yılına ve para birimine göre ayırır. Sipariş bekleyen onaylı alımlar bu yılın kullanılabilir bütçesinden düşülür. Örneğin 10.000 TL tutarındaki siparişin yarısı geldiğinde bütçeden 10.000 TL ayrılır. Teslim alınan 5.000 TL bu tutara dahildir.

Güncellemeden önce PostgreSQL yedeği alın. Uygulama açılırken 126 ve 127 numaralı veritabanı güncellemeleri uygulanır.

## v1.23 · Geçici teslimden iadeye

Çalışanın bilgisayarı servise gittiğinde **Zimmet Sepeti** üzerinden geçici cihaz verin, iade tarihini seçin ve açık servis kaydını bağlayın. Süre teslim günü başlar. Geciken cihaz, BT iadeyi kaydedene kadar çalışanın üzerinde kalır.

| Nereden başlanır? | Neler yapılabilir? |
|---|---|
| **Donanım → Yaşam döngüsü → Geçici zimmetler** | İade tarihini takip edin, başka bir yetkilinin onayına uzatma talebi gönderin ve fiziksel teslimi doğrulayın. |
| **Rezervasyon** | Ortak ekipmanı toplantı veya kişi için ayırın. Teslimden önce rezervasyonu serbest bırakın. |
| **Veri imha** | Stoktaki cihazları satış veya hurda için onaya gönderin. Kanıtı yükleyip başka bir yetkiliye doğrulatın. Türkçe ve İngilizce PDF tutanağını indirin ve işlemi cihaz kaydından tamamlayın. |
| **Şirket ayarları → Yenileme bütçesi** | Owner hesabıyla modülü açın. Departman bazında 12, 24 ve 36 aylık tahminleri karşılaştırın, cihazdan satın alma taslağı oluşturun. |

**Yenileme bütçesi varsayılan olarak kapalıdır.** Kapatıldığında kayıtlı fiyatlar korunur. Sağlık puanı ağırlıkları açık ekran için geçerlidir. Satış ve hurda işlemlerinde kanıt zorunluluğu ayrı bir ayardır.

## v1.22 · Microsoft 365 ve entegrasyon sağlığı

| Nereden başlanır? | Neleri kontrol edebilirsiniz? |
|---|---|
| **Lisanslar → Microsoft 365** | Kurumun toplam lisans sayısını ve eşleşmiş çalışanların departman dağılımını görün. Aylık birim fiyatla boş lisansların yıllık maliyetini hesaplayın. |
| **Entegrasyonlar → Genel bakış** | SMTP, IMAP, LDAP ve Entra işlem sonuçlarını izleyin. İlk hata ve toparlanma bildirimleri Owner hesabına gider. İsterseniz üçüncü ardışık hatada tek bir talep açılmasını sağlayın. |
| **Entegrasyonlar → Veri kalitesi** | Tekrarlanan seri numaralarını, eksik garanti tarihlerini, pasif çalışanlara bağlı cihazları ve departmanı eksik çalışanları inceleyin. |

**Güncelleme** — 124 numaralı veritabanı güncellemesinden önce PostgreSQL yedeği alın. Microsoft 365 raporlaması isteğe bağlıdır. Entra ve Intune üzerinden cihaz envanteri alınmaz.

### Microsoft Entra ID kurulumu

**Mevcut AD/LDAP bağlantınızı koruyarak Microsoft ile girişi açabilirsiniz.** Yerel hesaplar kullanılmaya devam eder. Aynı e-postaya sahip kayıtları bağlamadan önce inceleyebilirsiniz.

| Adım | Yapılacak işlem |
|---|---|
| Bağlantı | Owner hesabıyla **Entegrasyonlar → Microsoft Entra ID** ekranını açın. Sertifika veya istemci gizli değeriyle bağlantıyı test edin. |
| Önizleme | Çalışanları ve yönetici ilişkilerini kontrol edin. Grup kuralları erişim rolünü belirler. v1.22’de **Yalnızca eşlenen grupları aktar** seçeneğiyle kapsamı sınırlayabilirsiniz. |
| İlk eşitleme | Eşitlemeyi elle başlatın. Çakışan kayıtları inceleyin ve pilot hesapla Microsoft girişini deneyin. |
| Takip | Saatlik veya günlük eşitlemeyi açın. İşlem geçmişinden hataları takip edin. |

**Güncelleme öncesinde** PostgreSQL yedeği alın. 123 numaralı veritabanı güncellemesi Entra ID tablolarını ekler. Entegrasyon varsayılan olarak kapalıdır. Kurtarma için yerel Owner hesabını koruyun.

[Adım adım Entra ID kurulumu →](docs/ENTRA.tr.md)

## v1.20 · İşleri planlayın, onayları ve maliyetleri takip edin

| Ekran | Neler yapabilirsiniz? |
|---|---|
| **BT takvimi** | Gün, hafta ve ay görünümleri arasında geçiş yapın. Şirket, departman veya etkinlik türüne göre filtreleyin. Bakım planlayın ve seçili tarihleri hatırlatmalarla birlikte ICS dosyasına aktarın. |
| **Onaylar** | Yedi günü aşan talepleri bulun. Departman, para birimi ve tutara göre satın alma onay adımları ekleyin. Sipariş öncesi revize edilen alımları yeniden onaya gönderin. Ret işlemlerinde gerekçe zorunludur. |
| **Güvenlik Merkezi** | Yeni tarayıcı uyarılarını ve olay geçmişini inceleyin. Oturumları sonlandırın veya hesabı 30 dakika kilitleyin. Owner, gruplar için MFA zorunluluğu getirebilir ve başarısız giriş e-postaları için güvenilir ağları belirleyebilir. |
| **Yönetici paneli** | Donanım ve bakım maliyetlerini, lisans tahminlerini ve servis masası performansını karşılaştırın. Owner hesapları aylık PDF raporunu e-postayla alabilir. |

**Yükseltme ve izinler** — Veritabanını ve dosyaları yedekleyip `122_operations_center.sql` geçişini uygulayın. Yerleşik Admin grubuna `calendar:read` eklenir. Takvimdeki kayıtlar için kaynak modüllere de erişim gerekir. `executive:read` iznini yalnızca kurum genelindeki verileri görebilecek gruplara verin. Oturum yönetimi için `security:read` ve `security:manage` birlikte gerekir.

ICS dosyası dışa aktarma anındaki kayıtları içerir. Hatırlatmaları kullanmak için dosyayı takviminize aktarın. E-posta uyarıları ve aylık raporlar için SMTP ayarlarını tamamlayın.

## v1.19 · Güvenlik Merkezi ve grup izinleri

Kurum genelindeki erişimleri incelemek için **Ana panel → Güvenlik Merkezi** ekranını açın. Kendi oturumlarınızı ve iki aşamalı doğrulamanızı yönetmek için sol menüde adınıza tıklayın.

| Görünüm | Neyi kontrol edebilirsiniz? |
|---|---|
| Aktif oturumlar | Hesabı, IP adresini, tarayıcıyı ve oturumun bitiş zamanını karşılaştırın. Geçerli bir oturum o anda kullanılmıyor olabilir. |
| Başarısız girişler | Son 24 saat, 7 gün veya 30 gün içinde hesap ya da IP arayın. Hatalı MFA denemelerinde kodun kendisi saklanmaz. |
| Şüpheli hareketler | Kilitlenen hesapları, tekrarlanan hataları ve farklı IP adreslerinden açılan oturumları inceleyin. VPN ve ortak ağ kullanımı da uyarı oluşturabilir. |
| MFA durumu | Yerel MFA ayarı kapalı hesapları filtreleyin. Harici kimlik sağlayıcının politikaları bu orana dahil değildir. |

**BT kullanıcıları → İzin grupları** bölümünde `security:read` gibi bir izin arayın. Matris, izin tanımlarını doğrudan sunucudan alır.

- **Görüntüleme** — Yerleşik Admin grubunda `security:read` ve `storage:read` açıktır. Yedekleme ayarlarını ve geri yüklemeyi yalnızca Owner yönetir.
- **Operasyon** — Kuralları yönetmek için `automation:manage` gerekir. Satın alma için `procurement:manage` ve `dashboard:read` izinlerini birlikte verin.
- **Zamanlanmış özetler** — `report_schedule:manage`, `report:read` ve `report:export` izinlerini birlikte verin. Sistem, kurum geneli özetlerini göndermeden önce izinleri yeniden kontrol eder.

## v1.18 · Sayımdan satışa

| İşlem | Nereden başlayabilirim? |
|---|---|
| Açık oturumları kontrol et | Sol menüde adınıza tıklayarak **Hesap güvenliği** ekranını açın. Son girişleri inceleyin ve diğer oturumları sonlandırın. |
| Cihaz sat | Cihaz detayında **Sat** seçeneğini açın. Yöneticiye gönderin veya şirket politikası izin veriyorsa doğrudan satın. |
| Sayım farklarını takip et | Şirketi seçin, bağlantı kesilirse sekmeyi açık tutun ve taramaları tekrar gönderin. Eksikler için tek talep açın. |
| İş yükünü dengele | Servis masasında ekip yükünü ve önümüzdeki 60 dakika içinde süresi dolacak talepleri inceleyin. |
| Kısmi teslim al | Satın alma kaydına yalnızca gelen miktarı girin. Kalan miktar sonraki teslimata açık kalır. |
| Düzenli rapor al | Raporlarda günlük veya haftalık PDF ve Excel özetlerini kendi adresinize planlayın. |

Tarayıcı bildirimleri için HTTPS üzerinden **Hesap güvenliği** ekranında izin verin. Kurulumda `VAPID_SUBJECT` değerini yönetici iletişim adresinizle güncelleyin.

## v1.17 yenilikleri · Uyarıdan işleme

| Durum | ITACM ne yapabilir? |
|---|---|
| Garanti bitimine 30 gün kaldı | Servis masasında talep açar. Tek bir cihaz eşleşirse cihazı talebe bağlar. |
| Birden çok lisansın süresi dolmak üzere | Her çalıştırmada kural başına tek özet e-postayı kurum sahiplerine gönderir. |
| Uzak sunucuya yükleme başarısız oldu | Yerel kopyayı korur, kurum sahiplerine ve yöneticilere haber verir. Aynı hata sürdükçe bildirimi tekrarlamaz. |

**Otomasyon merkezi** · Otomasyon yetkisi olan kullanıcılar 30 adede kadar özel kural oluşturabilir. Koşulu, eşiği, isteğe bağlı etiket filtresini ve işlemi seçin. Beş dakikalık zamanlamayı etkinleştirmeden önce yeni eşleşmeleri önizleyin. İşlem geçmişinden başarısız işlemleri tekrar deneyebilirsiniz.

**Sistem sağlığı ve depolama** · Tanılama kontrollerini çalıştırın veya yerel disk, S3 ya da MinIO üzerinden tam bir yedek seçin. Veritabanını ve belgeleri doğruladıktan sonra kurtarma paketini indirin (en fazla 2 GiB). Paketi boş bir sunucuda ilk kurulum sırasında içe aktarın. Şifreli ayarlar için eski `JWT_SECRET` değerini güvenli şekilde saklayın. Uzak yedekleri kullanmak için depolama alanında listeleme ve nesne okuma izinleri gerekir.

## Aynı zimmette iki farklı yanıt

Yeni çalışan bilgisayarını teslim aldı, fakat monitörü ulaşmadı. Bilgisayarı onaylayıp yalnızca monitöre itiraz edebilir. BT ekibi aynı destek kaydı üzerinden monitörü geri alabilir veya yeniden onaya gönderebilir.

| **01 · Hazırlayın** | **02 · Teslim edin** | **03 · Doğrulayın** |
| --- | --- | --- |
| İşe başlayacak kişi için cihaz ayırın. Raftaki barkodu telefonla okutun. | Şirkete özel zimmet formu yazdırın veya dijital onay isteyin. | Departman bazlı sayım planlayın. Kayıp ve hasarlı cihazlar için ilişkili talep açın. |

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

</details>

## Hızlı kurulum

### Ubuntu 24.04 · Yeni kurulum

Git yüklü bir sunucuda aşağıdaki komutları çalıştırın. Betik eksik paketler için izin ister, Docker yetkisini kontrol eder ve iki servis de hazır olana kadar bekler. Sunucuya Node.js veya npm kurmanız gerekmez.

```sh
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

**Erişim seçimi** — Enter ile yalnızca sunucudan erişim açık kalır. Başka bir bilgisayardan bağlanmak için terminalde gösterilen SSH komutunu o bilgisayarda çalıştırın ve [ITACM](http://127.0.0.1:8000) adresini açın. Güvenilir yerel ağdan doğrudan erişim için listedeki sunucu IP’sini yazın ve çıktıda gösterilen LAN adresini açın. HTTP şifresizdir. Üretimde HTTPS kullanın.

Bu betikle kurulan bir sistemde `bash scripts/install-ubuntu.sh --lan 10.42.0.12` ile erişimi değiştirebilirsiniz. Örnek IP yerine kendi sunucu IP’nizi yazın. Yalnızca yerel erişime dönmek için `bash scripts/install-ubuntu.sh --local` çalıştırın. Kurulum anahtarı komutunu sunucuda çalıştırıp anahtarı yalnızca web sihirbazına girin.

**8000 portu kullanımdaysa** ilk çalıştırmada `bash scripts/install-ubuntu.sh --port 8080` kullanın. Kurulum yarıda kalırsa `.env` dosyasını koruyup `bash scripts/install-ubuntu.sh` komutunu yeniden çalıştırın. Betik kayıtlı portu ve anahtarları kullanır. Portu sonradan değiştirmek için yalnızca `API_PORT=127.0.0.1:8080` satırını düzenleyin. Tarayıcıda ve SSH tünelinde de seçtiğiniz portu kullanın.

### Diğer platformlar ve alan adıyla kurulum

Yerel kurulum için Git, npm ile birlikte Node.js 22.13 veya üzeri ve Compose v2 destekli Docker gerekir.

```sh
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
```

**New installation** seçeneğini seçin, yönetici e-postasını girin ve **Local / plain HTTP** ile devam edin. Sihirbaz `.env` dosyasını oluşturur. Erişimi bu bilgisayarla sınırlamak için uygulamayı başlatmadan önce dosyada `API_PORT=127.0.0.1:8000` ayarını kullanın.

```sh
docker compose up -d
docker compose ps
```

**[localhost:8000](http://localhost:8000)** adresini açıp çalışma alanınızı oluşturun. Kurulum anahtarı için sunucuda `docker compose exec api node scripts/setup-key.js` çalıştırın. Sihirbazdaki yönetici e-postasını kullanın.

> Telefon kamerasıyla barkod okutmak için HTTPS kullanın. Mevcut bir kurulumu taşıyorsanız yeni çalışma alanı oluşturmadan önce [taşıma ve kurtarma rehberini](docs/operations.tr.md) inceleyin.

## Başka neleri yönetebilirsiniz?

| Alan | Yapabilecekleriniz |
| --- | --- |
| Envanter | Mobil hatları, lisansları, sarf malzemelerini, onarımları ve ağ bağlantılarını takip edin. Fiziksel sayım yapın. |
| Servis masası | Talepleri ekip kuyruklarına yönlendirin, onay isteyin, SLA hedeflerini izleyin. Çalışana verilen yanıtları ekip içi notlardan ayrı tutun. |
| Satın alma | Teklifleri karşılaştırın, siparişleri onaylayın, mal kabulünü ve sağlayıcı sözleşmelerini takip edin. |
| Organizasyon | Şirketleri, departmanları ve yönetici ilişkilerini düzenleyin. AD/LDAP bağlantısı veya OpenID Connect ile oturum açmayı yapılandırın. |
| Raporlama | Amortismanı inceleyin, özel raporlar hazırlayın ve işlem geçmişini denetleyin. |

## İşletim ve bakım

Web arayüzü ayrı bir derleme gerektirmez. Docker Compose, Node.js API sunucusunu ve PostgreSQL 16'yı çalıştırır. Güncellerken iki veri birimini de koruyun. Veritabanı kayıtları `db-data` içinde, yüklenen dosyalar `app-data` içinde saklanır. **`docker compose down -v` komutu ikisini de siler.**

[Sunucu kurulumu, yedekleme ve API](docs/operations.tr.md) · [Yapılandırma](.env.example) · [Değişiklikler](CHANGELOG.md) · [Güvenlik politikası](SECURITY.md)

[Depolama, harici yedekleme ve performans sonuçları](docs/storage.tr.md)

### Geliştirme

```sh
npm ci
npm run lint
npm test
npm run test:db
```

Veritabanı testleri Docker üzerinde geçici bir PostgreSQL örneği başlatır. Yerel geliştirme için `.env` dosyasında erişilebilir bir veritabanı tanımlayın ve `npm run dev` komutunu çalıştırın.

[Katkıda bulunma](CONTRIBUTING.md) · [MIT lisansı](LICENSE)
