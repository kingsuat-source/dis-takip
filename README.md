# Diş Teknisyeni İş Takip Uygulaması

Android uyumlu, barkod/QR okuyuculu, internetsiz çalışabilen ve **her yeni ayda otomatik sıfırlanan** iş takip uygulaması.

## Özellikler
- **Ana Dallar ve Alt Türler:**
  - **Protez:** Çift Çene, Tek Çene
  - **Tamir:** Kırık Tamiri, Diş İlavesi, Besleme, Kroşe İlavesi
- **Kamera ile Barkod / QR Kod Okuma:**
  - Android Chrome üzerinden canlı kamera ile barkod tarama
  - Fener (torch) desteği (cihaz destekliyorsa)
  - Fotoğraftan okuma seçeneği
  - Aynı barkod bu ay zaten girildiyse otomatik uyarı
  - QR kod içinde bilgi (doktor, hasta, tür, not) varsa otomatik doldurma
- **Aylık Otomatik Sıfırlama:**
  - Her yeni ayda (ör. 1 Ocak) ana ekran sayaçları ve aktif liste otomatik **0'dan** başlar.
  - Geçmiş ay **Arşiv** sekmesinde saklanır.
  - İstenirse manuel **"Bu Ayı Arşivle ve Sıfırla"** butonu kullanılabilir.
- **Yedekleme ve Excel:**
  - Bu ayı Excel (CSV) olarak indirme
  - Tüm verileri JSON yedek olarak indirme ve geri yükleme

## Bilgisayarda Denemek İçin
`index.html` dosyasına çift tıklayarak tarayıcıda hemen açıp deneyebilirsin.

## Android Telefona Kurmak ve Kamerayı Kullanmak İçin
Android'de kamera izninin çalışması için uygulamanın **HTTPS** (güvenli) bir adreste açılması gerekir. En kolay ücretsiz yöntem:
1. **Netlify Drop** (`https://app.netlify.com/drop`) sitesine gir.
2. `dis_teknisyeni_app` klasörünün tamamını sürükleyip bırak.
3. Sana verdiği `https://...netlify.app` linkini Android telefonunda **Chrome** ile aç.
4. Sağ üstteki **⋮** menüsünden **"Ana ekrana ekle"** de.

Artık telefonunda normal bir uygulama gibi ikon olarak görünür, internetsiz çalışır ve kamerayla barkod tarayabilir.
