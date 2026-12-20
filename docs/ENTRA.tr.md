# Microsoft Entra ID ile hibrit kurulum

**Entegrasyonlar → Microsoft Entra ID** ekranını yerel Owner hesabıyla açın. LDAP ayarlarını koruyun. Pilot boyunca yerel Owner oturumunu açık tutun.

## İlk bağlantı

1. Microsoft Entra yönetim merkezinde tek kiracılı bir uygulama kaydedin. Web dönüş adresini ITACM ekranındaki değerle birebir eşleştirin. Örneğin `https://itacm.example.com/api/auth/sso/callback`. Yerel ağdaki HTTP adresiyle giriş için önce HTTPS yapılandırın.
2. Microsoft Graph uygulama izinlerinden kullanıcılar için `User.Read.All`, grup kuralları için `GroupMember.Read.All` ekleyin ve yönetici onayı verin.
3. ITACM'ye kiracı ve uygulama kimliklerini girin. İstemci gizli değerini veya [sertifika kimlik bilgilerini](https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials) tanımlayın. Özel anahtarı Microsoft'a yüklemeyin.
4. Dizin bağlantısını açın, bağlantıyı test edin ve kaydedin. Test, tarayıcıdaki giriş yönlendirmesini doğrulamaz.

## Kontrollü geçiş

- İlk denemede genel portal erişimini kapalı tutun. Küçük bir pilot grubun nesne kimliğini Portal rolüne bağlayın. Kurallar hesap rollerini belirler. Çalışan aktarımı tüm uygun üyeleri kapsar. Doğrudan grup üyeliklerinde ilk eşleşme kazanır.
- Önizlemede oluşturulacak ve devre dışı kalacak kayıtları kontrol edin. İlk eşitlemeyi elle çalıştırın. Kimlikler sekmesinde çakışmaları inceleyin. Bağlantı kurmadan önce çalışanı ve mevcut hesabın yetkilerini doğrulayın. Mevcut AD hesabı kendi rolünü korur.
- Microsoft girişini etkinleştirin. Gizli pencerede pilot üyeyle giriş yapın. Aynı çalışanın iki kez oluşmadığını, LDAP girişinin çalıştığını ve eşleşmeyen bir hesabın reddedildiğini kontrol edin.
- Ardından saatlik veya günlük eşitlemeyi seçin. Günlük saat UTC'dir. [Artımlı kullanıcı eşitlemesi](https://learn.microsoft.com/en-us/graph/delta-query-users) sonrasındaki hataları Geçmiş sekmesinden izleyin. Devre dışı bırakılan hesapları yeniden açmadan önce erişimi gözden geçirin.
