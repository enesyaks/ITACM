# Microsoft Entra ID ile hibrit kurulum

**Entegrasyonlar → Microsoft Entra ID** ekranını yerel Owner hesabıyla açın. LDAP ayarlarını koruyun. Pilot boyunca yerel Owner oturumunu açık tutun.

## İlk bağlantı

1. Microsoft Entra yönetim merkezinde tek kiracılı bir uygulama kaydedin. Web dönüş adresini ITACM ekranındaki değerle birebir eşleştirin. Örneğin `https://itacm.example.com/api/auth/sso/callback`. Yerel ağdaki HTTP adresiyle giriş için önce HTTPS yapılandırın.
2. Microsoft Graph uygulama izinlerinden kullanıcılar için `User.Read.All`, grup kuralları için `GroupMember.Read.All` ekleyin ve yönetici onayı verin.
3. ITACM'ye kiracı ve uygulama kimliklerini girin. İstemci gizli değerini veya [sertifika kimlik bilgilerini](https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials) tanımlayın. Özel anahtarı Microsoft'a yüklemeyin.
4. Dizin bağlantısını açın, bağlantıyı test edin ve kaydedin. Test, tarayıcıdaki giriş yönlendirmesini doğrulamaz.

## Kontrollü geçiş

- İlk denemede genel portal erişimini kapalı tutun. Küçük bir pilot grubun nesne kimliğini Portal rolüne bağlayın. Kurallar hesap rollerini belirler. Kapsam sınırı kapalıyken tüm uygun üyeler aktarılır. Doğrudan grup üyeliklerinde ilk eşleşme kazanır.
- Önizlemede oluşturulacak ve devre dışı kalacak kayıtları kontrol edin. İlk eşitlemeyi elle çalıştırın. Kimlikler sekmesinde çakışmaları inceleyin. Bağlantı kurmadan önce çalışanı ve mevcut hesabın yetkilerini doğrulayın. Mevcut AD hesabı kendi rolünü korur.
- Microsoft girişini etkinleştirin. Gizli pencerede pilot üyeyle giriş yapın. Aynı çalışanın iki kez oluşmadığını, LDAP girişinin çalıştığını ve eşleşmeyen bir hesabın reddedildiğini kontrol edin.
- Ardından saatlik veya günlük eşitlemeyi seçin. Günlük saat UTC'dir. [Artımlı kullanıcı eşitlemesi](https://learn.microsoft.com/en-us/graph/delta-query-users) sonrasındaki hataları Geçmiş sekmesinden izleyin. Devre dışı bırakılan hesapları yeniden açmadan önce erişimi gözden geçirin.

## v1.22 seçenekleri

- **Yalnızca eşlenen grupları aktar** seçeneğini ilk eşitlemeden önce açın. En az bir grup gerekir. Doğrudan üyeler kapsama alınır. Dizin okuma izinleri kiracı genelinde kalır. Önceden aktarılmış bir kişinin gruptan çıkması çalışan kaydını silmez. Eşitleme sonrasında Microsoft girişi kapanır. Yeniden eklenen pasif hesapları elle inceleyin.
- **Microsoft 365** isteğe bağlıdır. [Abonelikleri okumak](https://learn.microsoft.com/en-us/graph/api/subscribedsku-list?view=graph-rest-1.0) için Microsoft Graph uygulama izni olarak `LicenseAssignment.Read.All` ekleyin ve yönetici onayı verin. Cihaz izni gerekmez. Grup kapsamı veya lisans ayarı değiştiğinde önce önizleyin ve elle eşitleyin.
- **Lisanslar → Microsoft 365** ekranı Owner hesabına açıktır. Toplamlar tüm kiracıyı, kişi ve departman kırılımı eşleşmiş kayıtları gösterir. İlk birim fiyatın para birimi diğer ürünlere de uygulanır. Tahmin, boş lisans sayısı × aylık birim fiyat × 12 üzerinden hesaplanır. Sözleşme koşulları ve kullanım etkinliği hesaba katılmaz.
- Giriş bağlantısını kopyalayıp gizli pencerede test edin. Client Secret bitiş tarihini elle girin. Sertifika tarihi otomatik okunur.
- **Entegrasyonlar → Genel bakış** son işlemleri gösterir. SMTP gönderimi, IMAP yoklaması ve dizin eşitlemesinde ilk hata ve toparlanma Owner bildirimlerine düşer. Üçüncü ardışık hatada talep oluşturmak için ilgili seçeneği ve Servis Masası’nı etkinleştirin. Yedekleme kendi uyarı akışını kullanır.
