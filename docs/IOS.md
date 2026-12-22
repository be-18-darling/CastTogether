# iOS (0.1, не збирався)
Потрібні Mac, Xcode 15+ і безкоштовний або платний обліковий запис Apple Developer для запуску на пристрої.

    brew install xcodegen
    cd apps/ios && xcodegen        # створює TogetherCast.xcodeproj
    open TogetherCast.xcodeproj    # оберіть Team у Signing, запустіть на iPhone

WebRTC: `stasel/WebRTC` (BSD-3, неофіційні збірки офіційного коду, зараз M156). Для релізу зафіксуйте версію замість `branch: latest`.
Адресу сервера кімнати вводьте з IP комп’ютера в локальній мережі. HTTP без шифрування дозволений лише для локальної мережі (`NSAllowsLocalNetworking`); для інтернету потрібен HTTPS.
## Що є
Створення й приєднання за запрошенням, чат, перегляд трансляції (iPhone та iPad), трансляція камери хостом (H.264 апаратно через VideoToolbox), ліміти тарифу, ICE restart.
## Чого немає
Трансляція екрана: потрібне розширення ReplayKit Broadcast Upload Extension, окремий процес із ліміту пам’яті близько 50 МБ, воно ще не написане. Також немає синхронного плеєра, голосу, Auto Quality, акаунтів і StoreKit, тестів. Код написаний без компіляції.
