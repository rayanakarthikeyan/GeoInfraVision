export const maintenanceLanguages = { en: 'English', te: 'తెలుగు', hi: 'हिन्दी' };

// Each row has the interface text in English, Telugu and Hindi.
const entries = `
Language|భాష|भाषा
Survey workspace|సర్వే కార్యస్థలం|सर्वे कार्यक्षेत्र
Citizen report|పౌర ఫిర్యాదు|नागरिक शिकायत
Sign out|సైన్ అవుట్|साइन आउट
Municipal maintenance|పురపాలక నిర్వహణ|नगरपालिका रखरखाव
Maintenance sections|నిర్వహణ విభాగాలు|रखरखाव अनुभाग
Issues & map|సమస్యలు, మ్యాప్|समस्याएँ और नक्शा
Budget|బడ్జెట్|बजट
Wards & rates|వార్డులు, ధరలు|वार्ड और दरें
Edge processing|స్థానిక ప్రాసెసింగ్|स्थानीय प्रोसेसिंग
Open tickets|పరిష్కారం కాని సమస్యలు|लंबित टिकट
Verified fixed|మరమ్మతు నిర్ధారించబడింది|मरम्मत की पुष्टि हुई
Citizen reports|పౌర ఫిర్యాదులు|नागरिक शिकायतें
Ward issues|వార్డు సమస్యలు|वार्ड की समस्याएँ
Status filter|స్థితి ప్రకారం|स्थिति के अनुसार
Ward filter|వార్డు ప్రకారం|वार्ड के अनुसार
Open issues|పరిష్కారం కాని సమస్యలు|लंबित समस्याएँ
All statuses|అన్ని స్థితులు|सभी स्थितियाँ
All wards|అన్ని వార్డులు|सभी वार्ड
High|అధికం|उच्च
Medium|మధ్యస్థం|मध्यम
Lower|తక్కువ|कम
Fixed|మరమ్మతు పూర్తయింది|मरम्मत पूरी
New field issue|క్షేత్రంలో గుర్తించిన కొత్త సమస్య|मैदानी जाँच से नई समस्या
Unassigned ward|వార్డు కేటాయించలేదు|वार्ड तय नहीं है
No tickets match these filters.|ఈ ఎంపికలకు సరిపోయే సమస్యలు లేవు.|इन फ़िल्टर से कोई टिकट नहीं मिला।
Ticket #{id}|సమస్య #{id}|टिकट #{id}
Ward assignment requires a ground point inside one boundary.|వార్డును కేటాయించాలంటే స్థానం ఒక వార్డు సరిహద్దులో ఉండాలి.|वार्ड तय करने के लिए स्थान किसी एक वार्ड की सीमा में होना चाहिए।
Priority {score}/100 · {reports} linked citizen reports · {observations} observations|ప్రాధాన్యత {score}/100 · {reports} సంబంధిత పౌర ఫిర్యాదులు · {observations} పరిశీలనలు|प्राथमिकता {score}/100 · {reports} जुड़ी नागरिक शिकायतें · {observations} अवलोकन
severity|తీవ్రత|गंभीरता
population|జనాభా|जनसंख्या
equity|సమాన అవకాశాలు|समता
facility|ప్రజా సదుపాయానికి దూరం|सार्वजनिक सुविधा से दूरी
corroboration|పౌర ఫిర్యాదు ద్వారా మద్దతు|नागरिक शिकायत से समर्थन
Assignee|బాధ్యత వహించే వ్యక్తి|ज़िम्मेदार व्यक्ति
Unassigned|కేటాయించలేదు|अभी तय नहीं
Download work order PDF|పని ఉత్తర్వు PDF డౌన్‌లోడ్|कार्यादेश PDF डाउनलोड करें
Add a before photo to enable the work order.|పని ఉత్తర్వు కోసం మరమ్మతుకు ముందున్న ఫోటోను జోడించండి.|कार्यादेश के लिए मरम्मत से पहले की फ़ोटो जोड़ें।
Merge duplicate ticket|నకిలీ సమస్యను విలీనం చేయండి|डुप्लिकेट टिकट मिलाएँ
Keep ticket number|కొనసాగించాల్సిన సమస్య సంఖ్య|रखने वाले टिकट का नंबर
Merge evidence|ఆధారాలను విలీనం చేయండి|साक्ष्य मिलाएँ
Open linked ticket #{id}|సంబంధిత సమస్య #{id} తెరవండి|जुड़ा टिकट #{id} खोलें
Awaiting a nearby verified issue|సమీప సమస్య నిర్ధారణ కోసం వేచి ఉంది|पास की सत्यापित समस्या की प्रतीक्षा है
Candidate|పరిశీలనలో|जाँच के लिए प्रस्तावित
Verified issue|నిర్ధారిత సమస్య|सत्यापित समस्या
Work approved|పని ఆమోదించబడింది|कार्य स्वीकृत
Pothole|రోడ్డుపై గుంత|सड़क का गड्ढा
Garbage pile|చెత్త కుప్ప|कचरे का ढेर
Waterlogging|నీరు నిల్వ ఉండటం|जलभराव
Blocked drain|మూసుకుపోయిన కాలువ|बंद नाली
Damaged streetlight|దెబ్బతిన్న వీధి దీపం|खराब स्ट्रीट लाइट
Maintenance ward map|నిర్వహణ వార్డుల మ్యాప్|रखरखाव वार्ड का नक्शा
Named officer or drone operator access is required.|పేరు నమోదు చేసిన అధికారి లేదా డ్రోన్ ఆపరేటర్ ఖాతా అవసరం.|नामित अधिकारी या ड्रोन ऑपरेटर का खाता चाहिए।
Back to sign in|సైన్ ఇన్‌కి తిరిగి వెళ్లండి|साइन इन पर वापस जाएँ
Report a street issue|వీధి సమస్యను నివేదించండి|सड़क या गली की समस्या बताएँ
Choose the issue location|సమస్య స్థలాన్ని ఎంచుకోండి|समस्या का स्थान चुनें
Citizen issue pin map|పౌర ఫిర్యాదు స్థల మ్యాప్|नागरिक शिकायत का नक्शा
Click the map to drop a pin or enter coordinates from the location.|మ్యాప్‌పై స్థలాన్ని గుర్తించండి లేదా దాని అక్షాంశం, రేఖాంశం నమోదు చేయండి.|नक्शे पर स्थान चुनें या उस जगह के निर्देशांक भरें।
Issue details|సమస్య వివరాలు|समस्या का विवरण
Latitude|అక్షాంశం|अक्षांश
Longitude|రేఖాంశం|देशांतर
Issue category|సమస్య రకం|समस्या की श्रेणी
What needs attention?|ఏ సమస్యను పరిష్కరించాలి?|किस समस्या पर ध्यान चाहिए?
Send issue report|ఫిర్యాదు పంపండి|शिकायत भेजें
Check a report|ఫిర్యాదు స్థితిని చూడండి|शिकायत देखें
Tracking reference|ట్రాకింగ్ సంఖ్య|ट्रैकिंग नंबर
Check status|స్థితిని చూడండి|स्थिति देखें
Report received. Tracking reference {reference}|ఫిర్యాదు అందింది. ట్రాకింగ్ సంఖ్య {reference}|शिकायत मिली। ट्रैकिंग नंबर {reference}
Report reference not found.|ఫిర్యాదు సంఖ్య కనబడలేదు.|शिकायत का नंबर नहीं मिला।
Drop a pin or enter coordinates.|మ్యాప్‌లో స్థలాన్ని గుర్తించండి లేదా అక్షాంశం, రేఖాంశం నమోదు చేయండి.|नक्शे पर स्थान चुनें या निर्देशांक भरें।
Received|అందింది|प्राप्त
Linked to a verified ticket|నిర్ధారిత సమస్యతో జత చేయబడింది|सत्यापित टिकट से जोड़ा गया
Repair verified fixed|మరమ్మతు పూర్తయినట్లు నిర్ధారించారు|मरम्मत पूरी होने की पुष्टि हुई
Severity|తీవ్రత|गंभीरता
Minor|స్వల్పం|मामूली
Low|తక్కువ|कम
Moderate|మధ్యస్థం|मध्यम
Serious|తీవ్రమైనది|गंभीर
Urgent|తక్షణ చర్య అవసరం|तत्काल
Issue description|సమస్య వివరణ|समस्या का विवरण
Ground location source|స్థలాన్ని ఎలా నిర్ధారించారు?|स्थान की पुष्टि का स्रोत
Surveyed point or verified pin|సర్వే చేసిన స్థానం లేదా నిర్ధారిత మ్యాప్ గుర్తు|सर्वे किया गया स्थान या सत्यापित पिन
Nearby school or hospital|సమీప పాఠశాల లేదా ఆసుపత్రి|पास का स्कूल या अस्पताल
Facility distance (m)|సదుపాయానికి దూరం (మీ)|सुविधा की दूरी (मी.)
Measured quantity|కొలిచిన పరిమాణం|मापी गई मात्रा
Unit|కొలత ప్రమాణం|इकाई
Measurement source|కొలతకు ఆధారం|माप का स्रोत
Estimate area from a calibrated image|కాలిబ్రేట్ చేసిన చిత్రంతో విస్తీర్ణాన్ని లెక్కించండి|स्केल वाली तस्वीर से क्षेत्रफल निकालें
Image rectangle width (px)|చిత్రంలో దీర్ఘచతురస్రం వెడల్పు (px)|चित्र में आयत की चौड़ाई (px)
Image rectangle height (px)|చిత్రంలో దీర్ఘచతురస్రం ఎత్తు (px)|चित्र में आयत की ऊँचाई (px)
Verified ground scale (m/px)|నిర్ధారిత భూ స్కేలు (మీ/px)|सत्यापित ज़मीनी स्केल (मी/px)
Repair assignee|మరమ్మతు బాధ్యత వహించే వ్యక్తి|मरम्मत के लिए ज़िम्मेदार व्यक्ति
Review outcome|పరిశీలన ఫలితం|समीक्षा का परिणाम
Review notes|పరిశీలన గమనికలు|समीक्षा के नोट
Save review|పరిశీలనను సేవ్ చేయండి|समीक्षा सहेजें
Add proposed issue|సమస్యను పరిశీలనకు జోడించండి|समस्या को जाँच के लिए जोड़ें
Before and after audit|మరమ్మతు ముందు, తర్వాత ఆధారాల పరిశీలన|मरम्मत से पहले और बाद की जाँच
Officer view of originals|అధికారి కోసం అసలు చిత్రాలు|अधिकारी के लिए मूल तस्वीरें
Before|ముందు|पहले
After|తర్వాత|बाद में
Awaiting evidence|ఆధారాల కోసం వేచి ఉంది|साक्ष्य की प्रतीक्षा है
Evidence phase|ఆధారం ఏ దశలోది?|साक्ष्य का चरण
Photo|ఫోటో|फ़ोटो
Evidence date or source|ఆధారం తేదీ లేదా మూలం|साक्ष्य की तारीख या स्रोत
Save photo|ఫోటోను సేవ్ చేయండి|फ़ोटो सहेजें
Repair verification notes|మరమ్మతు నిర్ధారణ గమనికలు|मरम्मत की पुष्टि के नोट
I reviewed both photos and confirmed the same issue location and repair.|రెండు ఫోటోలను పరిశీలించి, స్థలం ఒకటేనని మరియు మరమ్మతు పూర్తయిందని నిర్ధారించాను.|मैंने दोनों फ़ोटो देखकर उसी स्थान पर मरम्मत की पुष्टि की है।
Verify fixed|మరమ్మతును నిర్ధారించండి|मरम्मत की पुष्टि करें
Estimate unavailable|ఖర్చు అంచనా అందుబాటులో లేదు|लागत का अनुमान उपलब्ध नहीं है
Repair budget|మరమ్మతుల బడ్జెట్|मरम्मत का बजट
Choose a ward and set its spending limit. Verified repairs with cost estimates are considered in priority order.|వార్డును ఎంచుకుని ఖర్చు పరిమితిని నిర్ణయించండి. ఖర్చు అంచనా ఉన్న నిర్ధారిత మరమ్మతులను ప్రాధాన్యత క్రమంలో పరిశీలిస్తాం.|वार्ड चुनें और खर्च की सीमा तय करें। लागत अनुमान वाली सत्यापित मरम्मतें प्राथमिकता क्रम में देखी जाती हैं।
Ward|వార్డు|वार्ड
Choose a ward|వార్డును ఎంచుకోండి|वार्ड चुनें
Available budget (₹)|అందుబాటులో ఉన్న బడ్జెట్ (₹)|उपलब्ध बजट (₹)
Preview repair plan|మరమ్మతుల ప్రణాళిక చూడండి|मरम्मत योजना देखें
Calculating plan…|ప్రణాళిక లెక్కిస్తోంది…|योजना बन रही है…
Budget limit|బడ్జెట్ పరిమితి|बजट की सीमा
Planned cost|ప్రణాళిక ఖర్చు|योजना की लागत
Available after plan|ప్రణాళిక తర్వాత మిగులు|योजना के बाद बची राशि
Recommended repairs|సిఫారసు చేసిన మరమ్మతులు|सुझाई गई मरम्मतें
Deferred repairs|వాయిదా వేసిన మరమ్మతులు|स्थगित मरम्मतें
Exceeds remaining budget|మిగిలిన బడ్జెట్‌కు మించిన ఖర్చు|बची राशि से अधिक लागत
Priority {score}/100|ప్రాధాన్యత {score}/100|प्राथमिकता {score}/100
No verified, costed repairs are available in this ward.|ఈ వార్డులో ఖర్చు అంచనా ఉన్న నిర్ధారిత మరమ్మతులు లేవు.|इस वार्ड में लागत अनुमान वाली कोई सत्यापित मरम्मत नहीं है।
None of the verified repairs fit this budget.|నిర్ధారిత మరమ్మతులేవీ ఈ బడ్జెట్‌లో సరిపోవు.|कोई सत्यापित मरम्मत इस बजट में नहीं आ रही है।
Review approval|ఆమోదానికి ముందు పరిశీలించండి|स्वीकृति की समीक्षा करें
Confirm budget approval|బడ్జెట్ ఆమోదాన్ని నిర్ధారించండి|बजट की स्वीकृति की पुष्टि करें
Approve the listed repairs for {total}?|జాబితాలోని మరమ్మతులకు {total} ఆమోదించాలా?|सूची की मरम्मतों के लिए {total} स्वीकृत करें?
Cancel|రద్దు చేయండి|रद्द करें
Approve repairs|మరమ్మతులను ఆమోదించండి|मरम्मतें स्वीकृत करें
Approving…|ఆమోదిస్తోంది…|स्वीकृति दी जा रही है…
Budget approved for the selected verified repairs.|ఎంచుకున్న నిర్ధారిత మరమ్మతులకు బడ్జెట్ ఆమోదించబడింది.|चुनी गई सत्यापित मरम्मतों का बजट स्वीकृत हो गया।
The proposed repairs or costs changed. Recalculate the budget plan.|మరమ్మతులు లేదా ఖర్చులు మారాయి. ప్రణాళికను మళ్లీ లెక్కించండి.|प्रस्तावित मरम्मत या लागत बदल गई है। योजना फिर बनाएँ।
No verified and costed ward tickets fit this budget.|ఖర్చు అంచనా ఉన్న నిర్ధారిత వార్డు సమస్యలు ఈ బడ్జెట్‌లో సరిపోవు.|लागत अनुमान वाला कोई सत्यापित वार्ड टिकट इस बजट में नहीं आता।
Select an available ward.|అందుబాటులో ఉన్న వార్డును ఎంచుకోండి.|उपलब्ध वार्ड चुनें।
Ward boundaries|వార్డు సరిహద్దులు|वार्ड की सीमाएँ
Ward import fields|వార్డు దిగుమతి ఫీల్డ్‌లు|वार्ड आयात के फ़ील्ड
GeoJSON file|GeoJSON ఫైల్|GeoJSON फ़ाइल
Replace ward boundaries|వార్డు సరిహద్దులను భర్తీ చేయండి|वार्ड की सीमाएँ बदलें
Schedule of Rates|ధరల పట్టిక|दर अनुसूची
Category|రకం|श्रेणी
Unit rate in rupees|యూనిట్ ధర రూపాయల్లో|प्रति इकाई दर रुपये में
Schedule and year|పట్టిక, సంవత్సరం|अनुसूची और वर्ष
Schedule title, item and year|పట్టిక పేరు, అంశం, సంవత్సరం|अनुसूची का नाम, मद और वर्ष
Save rate|ధరను సేవ్ చేయండి|दर सहेजें
Process drone footage locally|డ్రోన్ వీడియోను స్థానికంగా ప్రాసెస్ చేయండి|ड्रोन वीडियो स्थानीय रूप से प्रोसेस करें
Packet title|ప్యాకెట్ శీర్షిక|पैकेट का शीर्षक
Drone video|డ్రోన్ వీడియో|ड्रोन वीडियो
Synchronized GPS log (optional)|సమయంతో సరిపోలిన GPS లాగ్ (ఐచ్ఛికం)|समय से मेल खाता GPS लॉग (वैकल्पिक)
Processing…|ప్రాసెస్ అవుతోంది…|प्रोसेस हो रहा है…
Create edge packet|స్థానిక ప్యాకెట్‌ను సృష్టించండి|स्थानीय पैकेट बनाएँ
Transfer a masked packet|గోప్య వివరాలు దాచిన ప్యాకెట్‌ను బదిలీ చేయండి|निजी जानकारी छिपाया गया पैकेट भेजें
Queue packet JSON|ప్యాకెట్ JSONను క్యూకి జోడించండి|पैकेट JSON कतार में जोड़ें
Review keyframes|ముఖ్య ఫ్రేమ్‌లను పరిశీలించండి|मुख्य फ़्रेम देखें
Packet|ప్యాకెట్|पैकेट
Download masked packet|గోప్య వివరాలు దాచిన ప్యాకెట్‌ను డౌన్‌లోడ్ చేయండి|निजी जानकारी छिपाया गया पैकेट डाउनलोड करें
Frame|ఫ్రేమ్|फ़्रेम
Privacy-masked drone frame|గోప్య వివరాలు దాచిన డ్రోన్ ఫ్రేమ్|निजी जानकारी छिपाया गया ड्रोन फ़्रेम
Processed packets will appear here.|ప్రాసెస్ చేసిన ప్యాకెట్‌లు ఇక్కడ కనిపిస్తాయి.|प्रोसेस किए गए पैकेट यहाँ दिखेंगे।
Evidence saved.|ఆధారం సేవ్ అయింది.|साक्ष्य सहेजा गया।
Repair verified fixed.|మరమ్మతు పూర్తయినట్లు నిర్ధారించారు.|मरम्मत पूरी होने की पुष्टि हुई।
Ward boundaries imported.|వార్డు సరిహద్దులు దిగుమతి అయ్యాయి.|वार्ड की सीमाएँ आयात हुईं।
Rate saved.|ధర సేవ్ అయింది.|दर सहेजी गई।
Issue review saved.|సమస్య పరిశీలన సేవ్ అయింది.|समस्या की समीक्षा सहेजी गई।
Proposed issue added.|సమస్యను పరిశీలనకు జోడించారు.|प्रस्तावित समस्या जोड़ी गई।
Ticket merged.|సమస్యలు విలీనం అయ్యాయి.|टिकट मिला दिए गए।
Location source|స్థలానికి ఆధారం|स्थान का स्रोत
Field observation|క్షేత్ర పరిశీలన|मैदानी अवलोकन
each|ఒక్కొక్కటి|प्रति नग
Evidence merged into nearby ticket #{id}.|ఆధారాన్ని సమీప సమస్య #{id}తో విలీనం చేశారు.|साक्ष्य पास के टिकट #{id} में जोड़ा गया।
Required fields: ward_id, name, source. Optional: zone, officer, population, equity (0–100).|తప్పనిసరి ఫీల్డ్‌లు: ward_id, name, source. ఐచ్ఛికం: zone, officer, population, equity (0–100).|ज़रूरी फ़ील्ड: ward_id, name, source. वैकल्पिक: zone, officer, population, equity (0–100)।
Wards loaded: {count}. Supply a WGS84 GeoJSON FeatureCollection.|లోడ్ చేసిన వార్డులు: {count}. WGS84 GeoJSON FeatureCollection అందించండి.|लोड किए गए वार्ड: {count}। WGS84 GeoJSON FeatureCollection दें।
The selected file is not readable GeoJSON.|ఎంచుకున్న ఫైల్ చదవగల GeoJSON ఫైల్ కాదు.|चुनी गई फ़ाइल पढ़ने योग्य GeoJSON नहीं है।
Use CSV columns time_sec,latitude,longitude referenced to the start of the video. GPS tags show the aircraft position.|వీడియో ప్రారంభం ఆధారంగా time_sec,latitude,longitude CSV కాలమ్‌లను ఉపయోగించండి. GPS గుర్తులు డ్రోన్ స్థానాన్ని చూపుతాయి.|वीडियो की शुरुआत के आधार पर CSV में time_sec,latitude,longitude कॉलम इस्तेमाल करें। GPS टैग ड्रोन की स्थिति दिखाते हैं।
Choose a GeoInfraVision edge packet.|GeoInfraVision స్థానిక ప్యాకెట్‌ను ఎంచుకోండి.|GeoInfraVision का स्थानीय पैकेट चुनें।
Packets queued: {count}. Upload retries when the receiver is reachable.|క్యూలో ప్యాకెట్‌లు: {count}. స్వీకర్త అందుబాటులోకి రాగానే మళ్లీ అప్‌లోడ్ చేస్తుంది.|कतार में पैकेट: {count}। रिसीवर उपलब्ध होने पर अपलोड दोबारा होगा।
Connection unavailable. The packet is queued for retry.|కనెక్షన్ అందుబాటులో లేదు. మళ్లీ ప్రయత్నించడానికి ప్యాకెట్ క్యూలో ఉంది.|कनेक्शन उपलब्ध नहीं है। पैकेट दोबारा भेजने के लिए कतार में है।
Frames: {count}|ఫ్రేమ్‌లు: {count}|फ़्रेम: {count}
Aircraft GPS|డ్రోన్ GPS|ड्रोन GPS
Screening suggested {categories}. Confirm the issue from the original before adding it.|ప్రాథమిక పరిశీలనలో {categories} సూచించబడ్డాయి. జోడించే ముందు అసలు వీడియోలో సమస్యను నిర్ధారించండి.|प्रारंभिक जाँच ने {categories} सुझाए। जोड़ने से पहले मूल वीडियो में समस्या की पुष्टि करें।
No automatic candidate in this frame. Add a field observation if you saw an issue.|ఈ ఫ్రేమ్‌లో పరిశీలన కోసం ఏ సమస్యా సూచించబడలేదు. మీరు సమస్యను గమనిస్తే క్షేత్ర పరిశీలనను జోడించండి.|इस फ़्रेम में कोई समस्या अपने आप नहीं सुझाई गई। अगर आपने कोई समस्या देखी है, तो मैदानी अवलोकन जोड़ें।
Privacy-masked keyframe packet is ready.|గోప్య వివరాలు దాచిన ముఖ్య ఫ్రేమ్‌ల ప్యాకెట్ సిద్ధంగా ఉంది.|निजी जानकारी छिपाए गए मुख्य फ़्रेम का पैकेट तैयार है।
Frame linked to a proposed issue.|ఫ్రేమ్‌ను పరిశీలనలోని సమస్యకు జత చేశారు.|फ़्रेम को जाँच के लिए प्रस्तावित समस्या से जोड़ दिया गया।
Add ward boundaries and repair rates. Verify an issue with a ground location and a measured quantity before planning repairs.|వార్డు సరిహద్దులు, మరమ్మతు ధరలను జోడించండి. ప్రణాళికకు ముందు సమస్య స్థలాన్ని, కొలిచిన పరిమాణాన్ని నిర్ధారించండి.|वार्ड की सीमाएँ और मरम्मत की दरें जोड़ें। योजना बनाने से पहले समस्या का स्थान और मापी गई मात्रा सत्यापित करें।
`.trim().split('\n').map((row) => row.split('|'));

const translations = Object.fromEntries(entries.map(([source, te, hi]) => [source, { te, hi }]));

export function maintenanceText(language, source = '', values = {}) {
  const template = translations[source]?.[language] ?? source;
  return template.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
}

export function maintenanceMoney(language, paise) {
  return paise == null ? maintenanceText(language, 'Estimate unavailable') :
    new Intl.NumberFormat(`${language}-IN`, { style: 'currency', currency: 'INR', minimumFractionDigits: 0 })
      .format(paise / 100);
}
