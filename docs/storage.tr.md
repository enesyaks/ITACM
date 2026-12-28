# Sistem sağlığı ve depolama

Ayarlar → Sistem sağlığı ve depolama ekranını Owner ve Admin açabilir. Elle tarama, dosya yolları ve saklama sürelerini değiştirme yetkisi Owner ile sınırlıdır.

- Disk göstergesi DATA_DIR dosya sistemini ölçer. Docker Desktop üzerinde bu, sanal makinenin diskidir. Ayrı bir PostgreSQL sunucusunun veya NAS diskinin doluluğunu ayrıca izleyin.
- Her beş dakikada bir doluluk kontrol edilir. %80 ve %90 eşikleri yukarı geçildiğinde uygulama içi bildirim üretilir. Günlük son değerler aylık grafiğe girer. Tahmin, en az yedi günlük geçmişte son 31 ölçümün net artışına dayanır.
- Belge taraması günlük çalışır. 24 saatten eski, kaydı bulunamayan dosyaları listeler. Otomatik silme yapmaz. Eski veritabanı içi belgeler dosya boyutlarına dahil değildir.
- Okunan bildirimler 30, okunmayanlar 90, posta geçmişi 30 gün saklanır. Günlük temizlik oluşturma tarihine göre çalışır. Süreyi kısaltmak bir sonraki temizlikte eski kayıtları kaldırabilir. Zimmetler ve denetim geçmişi bu işlemin dışındadır.
- Aynı çalışan, zimmet ve belge türünde yalnızca birebir aynı dosya yeniden kullanılır. Farklı belgeler aynı isimle kaydedilebilir. İmza geçerliliği denetlenmez.
- Compose servislerinde günlük sınırı hizmet başına 5 × 10 MB, PostgreSQL paylaşımlı belleği 256 MiB. Değişiklik mevcut konteynerlere ancak aynı proje ve profillerle yeniden oluşturulduklarında uygulanır.

## Yedekleme

Otomatik yedekler varsayılan olarak kapalıdır. Etkinleştirmek için .env dosyasında BACKUP_ENABLED=1, BACKUP_HOUR=3, BACKUP_KEEP=7 ayarlarını kullanın. Yedi tam kopya ve yeni çift için yeterli alan planlayın. Yedekler hassas bilgi içerir. Hedefi yetkisiz erişime kapatın.

Aynı önekli .sql.gz ve .documents.tar.gz dosyalarını birlikte koruyun. Önce veritabanı, ardından belgeler okunur. Bu işlem atomik değildir. Aktif belge silme ve yükleme yapılmayan bir zaman seçin. Geri yükleme provasını boş bir veritabanında ve ayrı DATA_DIR ile yapın. SQL dosyasını gzip -dc ile açıp psql üzerinden yükleyin. Arşivin documents dizinini ayrı veri dizinine çıkartın. Kaynak JWT_SECRET değerini güvenli yedekten ayrıca temin edin. Bu çift taşıma sihirbazının tek dosyalı paketi değildir.

### Harici hedefler

NAS için sunucuda mevcut, yazılabilir bağlama yolunu NAS_BACKUP_PATH olarak ayarlayın. Bağlantıyı doğruladıktan sonra mevcut Compose profilini koruyarak docker-compose.yml ile compose.nas.yml dosyalarını birlikte kullanın. NAS bağlantısı düştüğünde yerel dizine yazılmaması için sunucuda bağlama denetimi kurun.

Owner hesabıyla HTTPS veya localhost üzerinden Ayarlar → Sistem sağlığı ve depolama bölümünü açın. Günlük yedeklemeyi, sunucu saatini ve yerel kopya sayısını seçin. Kaydedilen ayarlar ortam değişkenlerindeki zamanlamanın önüne geçer. S3 veya MinIO için mevcut bucket, bölge, klasör ön eki ve yalnızca yedeklemeye ayrılmış anahtarları girin. MinIO için güvenilir sertifikalı HTTPS adresi gerekir. Özel ağda sunucunun .env dosyasına `MINIO_ALLOWED_ORIGINS=https://minio.example.com:9000` ekleyip API konteynerini yeniden oluşturun. Birden fazla adresi virgülle ayırın.

MinIO sertifikasını kendi sertifika otoriteniz imzaladıysa otoritenin PEM dosyasını veri dizinine kopyalayın, yolunu `.env` dosyasına yazın ve API konteynerini yeniden oluşturun. Dosya yalnızca açılışta okunur.

```sh
docker compose cp minio-ca.crt api:/app/data/minio-ca.crt
# .env
NODE_EXTRA_CA_CERTS=/app/data/minio-ca.crt
docker compose up -d api
```

Bağlantı testi HeadBucket ile erişimi kontrol eder. Yazmayı doğrulamak için kaydedip elle yedek alın ve iki dosyayı da kontrol edin. Uzak saklama süresini bucket üzerinde yönetin. Anahtarlar şifreli saklanır. JWT_SECRET değerini yedeklerden ayrı ve güvenli saklayın.

Uzak yükleme başarısız olursa yerel yedek korunur ve yalnızca uzak kopya 5, 15, 45, 120 ve 240 dakika arayla en çok beş kez yeniden denenir. Yeni bir yedek alınırsa denemeler onun için sürer.

Saklama sayısı yalnızca uygulamanın kendi yazdığı `itacm-<tarih>_<saat>-<milisaniye>` adlı tam çiftlere uygulanır. Klasöre elle koyduğunuz dosyalar silinmez. Yarıda kesilen yedeğin kalıntısı uygulama yeniden açıldıktan en geç birkaç dakika sonra temizlenir ve geçmişe başarısız olarak yazılır.

Bu sürümden önce alınan yedekler iki adımlı doğrulama anahtarlarını düz metin taşır. Ne yapılacağı [işletim belgesindedir](operations.tr.md#kilitlenen-ownerı-kurtarma-parola--mfa-unutuldu).

### Büyük yedeği elle geri yükleme

Ekrandan geri yükleme 2 GiB ile sınırlıdır. Daha büyük yedek alınır, ancak ekran bunu "ekrandan geri yüklenemez" diye gösterir. Boş bir kurulumda, docker-compose.yml dosyasının bulunduğu klasörde ve kaynak sunucunun JWT_SECRET değeriyle şu adımları izleyin. İlk komutlar hedefteki veritabanının yerine yedeği koyar. POSTGRES_USER veya POSTGRES_DB değiştirdiyseniz `itacm` yerine onları yazın.

```sh
docker compose up -d          # ilk açılış bitene, giriş ekranı gelene kadar bekleyin
docker compose stop api
gzip -dc itacm-YEDEK.sql.gz | docker compose exec -T db psql -v ON_ERROR_STOP=1 --single-transaction -U itacm -d itacm
docker compose run --rm --no-deps -T api tar xzf - -C /app/data < itacm-YEDEK.documents.tar.gz
docker compose up -d
```

Ardından eski bir Owner hesabıyla girin ve birkaç belgeyi açarak denetleyin.

Alternatif olarak sunucuda rclone hedefi yapılandırın. Yedek dizinini okuyabilen bir hesaptan çalıştırın.

```sh
ITACM_BACKUP_REMOTE=arsiv:itacm bash scripts/copy-backup.sh /mnt/nas/itacm
```

Betik en yeni tamamlanmış çifti kopyalar. Harici hedefte silme yapmaz. Uzaktaki saklama süresini hedefte yönetin. Zamanlama ayrıca yapılandırılır.

## Yük testi · 19 Aralık 2026

Tekrarlamak için bağımlılıkları npm ci ile kurduktan sonra Docker açıkken bash scripts/storage-load.sh çalıştırın. Betik ayrı PostgreSQL 16 konteyneri oluşturur ve sonunda kaldırır.

10.000 çalışan, 50.000 cihaz, 100.000 talep, 250.000 zimmet, 1.000.000 denetim kaydı. Yerel HTTP üzerinden 100 farklı sentetik Admin oturumu. Her turda oturum başına beş ardışık okuma ve ardından üç ayrı dörder istekli grup. Toplam 1.536 istek, sıfır hata. Kimlik doğrulama için test oturumu belirteçleri kullanıldı. Parola giriş süresi ölçülmedi.

| İşlem | 1. tur | 2. tur | 3. tur |
|---|---:|---:|---:|
| 500 karma istek, toplam ms | 5257 | 5177 | 4961 |
| Sistem sağlığı p95, ms | 1047 | 1136 | 1039 |
| Envanter p95, ms | 1067 | 1137 | 1048 |
| Bildirimler p95, ms | 1051 | 1137 | 1020 |
| Denetim geçmişi p95, ms | 1351 | 1376 | 1366 |
| Talep listesi p95, ms | 1650 | 1586 | 1343 |
| Dashboard en yüksek, ms | 229 | 239 | 227 |
| Talep raporu en yüksek, ms | 346 | 273 | 270 |
| Zimmet PDF en yüksek, ms | 259 | 244 | 247 |
| Test süreci tepe RSS, MiB | 350 | 320 | 361 |

İlk testte 64 MiB paylaşımlı bellek sınırıyla bir talep sorgusu hata verdi. Liste sorgusu artık uygun filtrelerde önce sayfayı seçiyor, ardından ilişkili kayıtları getiriyor. Aynı anda gelen filtresiz denetim sayımları tek sorguyu paylaşıyor. Aynı 64 MiB ortamda tekrar ve sonrasında 256 MiB ortamda üç tur başarılı oldu.

Ayrı geri yükleme denemesinde 100.000 talep, 250.000 zimmet ve 1.000.000 denetim kaydı geri okundu. Örnek arşiv dosyası kaynakla birebir karşılaştırıldı. Fiziksel NAS ve bulut hedefi kullanılmadı. Test kısa süreli okuma yükünü ölçer. Gerçek ağ gecikmesi ve çok günlük yük ölçülmedi.

### Sürekli yazma ve büyük dosya yükü

Ayrı bir test veritabanında bash scripts/storage-load.sh --soak komutuyla 600 saniye boyunca 10 paralel yazıcı çalıştırıldı. 261.366 bildirim ve denetim kaydının sayısı veritabanından doğrulandı. Yazma gecikmesi p95 4 ms, p99 8 ms oldu.

HTTP üzerinden her beş saniyede üç adet 8 MiB sentetik PDF yükü gönderildi. 360 başarılı istekten 240 ayrı dosya oluştu. 120 tekrar mevcut kayda bağlandı. Her yanıtta saklanan baytlar karşılaştırıldı. Sınırı bir bayt aşan istek reddedildi. Yükleme ve doğrulama birlikte p95 156 ms, p99 177 ms sürdü. Test istemcisi ve sunucuyu içeren sürecin tepe RSS değeri 857 MiB oldu. Bu deneme PDF ayrıştırma ya da imza geçerliliği testi değildir.
