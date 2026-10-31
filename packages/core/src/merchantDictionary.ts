/**
 * What Indian households and individuals actually pay for, written as a table: one line per brand or payee, with the
 * spellings banks print, and the category it belongs to. A brand is matched whole-word on the cleaned narration, the
 * longest spelling wins ("amazon prime" beats "amazon"), and `generic` words (restaurant, pharmacy, rent) only
 * decide when no brand matched.
 *
 * Header line:  # <Category name> [| credit=<Category name>|none] [| only=debit|credit] [| generic]
 *   - the category is a name from the built-in tree (a test fails if one is missing or ambiguous)
 *   - money coming IN from a merchant is, unless said otherwise, a refund (`credit=` picks something else, `none` skips)
 *   - an income section is `only=credit`; a transfer section fits either direction
 * Entry line:   key: spelling, spelling, spelling*     (a trailing * matches the start of a word)
 *
 * The spellings are the ones seen on bank, UPI and card statements, including the registered company names that
 * statements show instead of the brand (Bundl Technologies for Swiggy, ANI Technologies for Ola).
 */

import { CATEGORY_CATALOGUE } from "./categoryCatalogue.js";

export interface MerchantEntry {
  key: string;
  /** category for money going out */
  category: string | null;
  /** category for money coming in (null: leave it for the person) */
  credit: string | null;
  generic: boolean;
  aliases: string[];
}

const TABLE = `
# Food delivery
swiggy: swiggy, bundl technologies, swiggy limited
zomato: zomato, eternal limited, eternal ltd, zomato limited
eatsure: eatsure, rebel foods, faasos, behrouz, oven story
box8: box8
freshmenu: freshmenu
ubereats: ubereats
magicpin: magicpin

# Fast food
mcdonalds: mcdonalds, mcdonald s, hardcastle restaurants, mc donalds
kfc: kfc, devyani international, kentucky fried
dominos: dominos, domino s, jubilant foodworks, dominos pizza
pizzahut: pizza hut, sapphire foods
subway: subway
burgerking: burger king, restaurant brands asia
tacobell: taco bell
wowmomo: wow momo, wow! momo
haldirams: haldiram, haldirams
biryaniblues: biryani blues, biryani by kilo, biryani by kg
barbequenation: barbeque nation, barbecue nation
lapinoz: la pino z, lapinoz, la pinoz
papajohns: papa john s, papa johns
dunkin: dunkin, dunkin donuts
baskin: baskin robbins
naturals: naturals ice cream
burgersingh: burger singh
chinesewok: chings secret, wok tok
goli: goli vada pav
rollsking: rolls king, kathi
sagar: sagar ratna, sarvana bhavan, saravana bhavan
mtr: mtr foods
vasudev: vasudev adigas, adigas
paradise: paradise biryani, paradise food court

# Cafes & coffee
starbucks: starbucks, tata starbucks
ccd: cafe coffee day, ccd, coffee day
bluetokai: blue tokai
thirdwave: third wave coffee
chaayos: chaayos
chaipoint: chai point, chai sutta bar, sutta bar
barista: barista, barista coffee
costa: costa coffee
timhortons: tim hortons
chaiwala: chai wala, tea stall, tea shop

# Sweets & bakery
theobroma: theobroma
monginis: monginis
bikanervala: bikanervala, bikano
~bengalisweets: sweets, sweet shop, mithai, mishtanna
~bakery: bakery, bakers, cake shop, cakes, confectionery
iba: iba bakery
winni: winni cakes, floweraura

# Restaurants | generic
restaurant: restaurant, restaurants, dhaba, bhojanalay, bhojan, caterers, catering, kitchen, food court, eatery, canteen, mess

# Bars, pubs & alcohol
liquor: liquor, wine shop, wines, beer shop, bar and restaurant, brewery, brewing, taproom
tasmac: tasmac, kerala beverages, bevco
toit: toit, effingut, bira91, bira 91

# Groceries
bigbasket: bigbasket, big basket, innovative retail concepts, supermarket grocery supplies
dmart: dmart, d mart, avenue supermarts, dmart ready
reliancefresh: reliance fresh, reliance smart, reliance retail, jiomart, jio mart
moreretail: more retail, more megastore, aditya birla retail
spencers: spencer s, spencers retail
starbazaar: star bazaar, star market
naturesbasket: nature s basket, natures basket, godrej nature
bigbazaar: big bazaar, future retail, easyday, easy day
nilgiris: nilgiri s, nilgiris
foodworld: food world, foodworld
ratnadeep: ratnadeep, heritage fresh
lulu: lulu hypermarket, lulu group
hypercity: hypercity
vishalmart: vishal mega mart, vishal megamart
~marketplacegrocer: kirana, general store, provision store, departmental store, super market, supermarket, mart, grocers, provisions, stores
milkbasket: milkbasket, country delight
organic: organic india, 24 mantra, fabindia organic, organic store

# Quick commerce orders
instamartcom: swiggy instamart
blinkit: blinkit, grofers, blink commerce
zepto: zepto, kiranakart
instamart: instamart
bbnow: bb now, bigbasket now, bbdaily, bb daily
dunzo: dunzo
bbquick: slikk, swish
flipkartminutes: flipkart minutes

# Vegetables & fruits
~sabzi: sabzi, vegetable, vegetables, fruits, fruit seller, kisan mandi, apmc, sabji
kisankonnect: kisan konnect, otipy, freshtohome veg

# Milk & dairy
amul: amul, gujarat cooperative milk, gcmmf
motherdairy: mother dairy, motherdairy
nandini: nandini, kmf, karnataka milk
aavin: aavin, tcmpf
milkymist: milky mist
hatsun: hatsun, arokya
~dairy: dairy, milk dairy, milk booth, milk centre, doodh

# Meat, fish & eggs
licious: licious, freshtohome, fresh to home, tendercuts, meatigo, zappfresh, meat shop, chicken centre, fish market, mutton shop


# Petrol
indianoil: indian oil, indianoil, iocl, ioc ltd, ioc petrol, xtrapremium, xtra rewards
bpcl: bharat petroleum, bpcl, bharat petro, bpcl petrol
hpcl: hindustan petroleum, hpcl, hp petrol, hp pay, power99
shell: shell india, shell petrol, shell retail, shell lubricants
nayara: nayara, nayara energy, essar oil
jiobp: jio bp, reliance bp mobility, reliance petroleum
~petrolpump: petrol pump, petrol bunk, fuel station, filling station, fuels, petroleum, petro

# Cooking gas
indane: indane, indian oil lpg
hpgas: hp gas, hpgas, hindustan petroleum lpg
bharatgas: bharat gas, bharatgas, bharat lpg
~lpg: lpg, gas cylinder, gas agency, gas booking, cylinder refill, domestic gas

# Piped gas
mgl: mahanagar gas, mgl
igl: indraprastha gas, igl
adanigas: adani total gas, atgl
gujarategas: gujarat gas, sabarmati gas, vadodara gas
gailgas: gail gas, gail, haryana city gas, maharashtra natural gas, mngl, think gas
~pngbill: png bill, piped gas, png payment

# Electricity
bescom: bescom, bangalore electricity, bescom bangalore
mescom: mescom, hescom, gescom, cescmysore, cesc mysore, chamundeshwari electricity
msedcl: msedcl, mseb, mahavitaran, maharashtra state electricity, mahadiscom
tatapower: tata power, tata power delhi, tata power ddl, tpddl, tp ddl
bses: bses rajdhani, bses yamuna, brpl, bypl, bses
adanielectric: adani electricity, aeml, adani electricity mumbai
torrent: torrent power
cesc: cesc, cesc limited, calcutta electric
kseb: kseb, kerala state electricity
tneb: tneb, tangedco, tnpdcl, tamil nadu electricity
apdiscom: apspdcl, apepdcl, apcpdcl, apdiscom
tgdiscom: tsspdcl, tsnpdcl, tgspdcl, tgnpdcl, telangana discom
uppcl: uppcl, uttar pradesh power, dvvnl, mvvnl, pvvnl, puvvnl, kesco, noida power
haryanapower: uhbvn, dhbvn, haryana bijli
pspcl: pspcl, punjab state power
rajdiscom: jvvnl, avvnl, jdvvnl, rvpn, rajasthan discom
mpdiscom: mpeb, mppkvvcl, mpmkvvcl, mppkvvcl, mpwz, madhya pradesh bijli
gujaratdiscom: pgvcl, ugvcl, mgvcl, dgvcl, gujarat urja
wbsedcl: wbsedcl, west bengal state electricity
odisha: tpcodl, tpwodl, tpnodl, tpsodl, wesco, nesco, southco, cesu
~discomgeneric: electricity, electricity bill, electric bill, power bill, light bill, current bill, bijli, discom, bijli bill, power supply

# Water
bwssb: bwssb, bangalore water supply, jal board, delhi jal board, djb, hmwssb, chennai metrowater, metro water
waterbill: water bill, water tax, water charges, municipal water, tanker, water supply, jal nigam, jal jeevan
watercan: water can, bisleri, aquaguard service, kent ro, ro service, pureit

# Internet & broadband
actfibernet: act fibernet, act broadband, atria convergence
airtelxstream: airtel xstream, airtel fibre, airtel fiber, airtel broadband, xstream fiber
jiofiber: jiofiber, jio fiber, jio airfiber, jio air fiber, airfiber
hathway: hathway, hathway cable
excitel: excitel
spectranet: spectranet
bsnlbroadband: bsnl broadband, bsnl ftth, bsnl bharat fibre, bharat fibre
youbroadband: you broadband, you telecom, yu broadband
alliance: alliance broadband, tikona, d vois, railwire, fastway, gtpl, den broadband, nxtra,
~wifibill: broadband, wifi bill, internet bill, internet charges, fibernet, ftth

# DTH & cable
tataplay: tata play, tata sky, tatasky, tataplay
dishtv: dish tv, dishtv, dish tv india, d2h, videocon d2h
sundirect: sun direct, sundirect
airteldth: airtel digital tv, airtel dth, digital tv
~dthgeneric: dth, dth recharge, cable tv, cable operator, set top box

# Prepaid recharge
jio: jio, reliance jio, jio infocomm, jio recharge, jio prepaid, jio payments
airtel: airtel, bharti airtel, airtel recharge, airtel prepaid
vi: vodafone idea, vodafone, idea cellular, vi prepaid, vi recharge, vi mobile
bsnl: bsnl, bsnl topup, bsnl recharge, mtnl, bsnl mobile
~mobilerecharge: mobile recharge, recharge, prepaid recharge, mob recharge, topup recharge, dth mobile recharge, talktime, data pack
paytmrecharge: paytm recharge, phonepe recharge, google pay recharge, amazon pay recharge, mobikwik recharge, freecharge recharge

# Postpaid bill
airtelpost: airtel postpaid, airtel post paid
jiopost: jio postpaid, jio post paid
vipost: vi postpaid, vodafone postpaid, vodafone post paid, idea postpaid
bsnlpost: bsnl postpaid
~postpaidgeneric: postpaid, post paid, postpaid bill, mobile bill, phone bill

# Landline & other bills
~landline: landline, telephone bill, telephone charges
broadbandlandline: bsnl landline, mtnl landline

# Metro
dmrc: dmrc, delhi metro, delhi metro rail
bmrcl: bmrcl, namma metro, bangalore metro
mmrcl: mmrcl, mumbai metro one, metro one, mumbai metro, mmopl
hyderabadmetro: hyderabad metro, l t metro, lt metro, hmrl
chennaimetro: cmrl, chennai metro
kolkatametro: kolkata metro, kmrc
~metrogeneric: metro rail, metro card, metro recharge, metro ticket, nmrc, noida metro, jaipur metro, kochi metro, kmrl

# Bus
redbus: redbus, red bus, abhibus, abhi bus, intrcity, zingbus, flixbus, ixigo bus
statebus: ksrtc, msrtc, tsrtc, apsrtc, gsrtc, rsrtc, upsrtc, hrtc, tnstc, kstdc, state transport, setc
citybus: bmtc, best undertaking, best bus, dtc bus, atc ahmedabad, mtc chennai
~bushire: bus ticket, bus fare, bus pass, travels, tours and travels, volvo

# Local train
railwayseason: railway season, season ticket, mumbai local, uts, uts ticket, utsonmobile, local train
mrvc: mrvc, cris, rail one, railone

# Trains
irctc: irctc, indian railway catering, irctc tourism, indian railways
trainman: trainman, confirmtkt, railyatri, rail yatri, railway reservation, ixigo train

# Taxi & ride hailing
uber: uber, uber india, uber ind, uber trip, uber rides
ola: ola cabs, olacabs, ani technologies, ola consumer, ola money postpaid
rapido: rapido, roppen transportation, rapido bike
meru: meru cabs, meru, savaari, bluesmart, blusmart, blu smart, namma yatri, indrive, in drive, quick ride, quickride, cabs, taxi, cab fare

# Auto rickshaw
~autoriksha: auto rickshaw, autorickshaw, auto fare, auto charges, auto driver, rickshaw

# Parking
~parking: parking, parking fee, parking charges, smart parking, parkplus, park plus, parkzap, parkmate

# Tolls & FASTag
fastag: fastag, fast tag, netc, netc fastag, nhai, toll, toll plaza, toll fee, paytm fastag, idfc fastag, icici fastag, airtel fastag, sbi fastag, hdfc fastag

# Courier & delivery
courier: dtdc, blue dart, bluedart, delhivery, india post, speed post, professional couriers, gati, ecom express, xpressbees, ekart, shadowfax, courier, porter, borzo, speedpost, shiprocket

# EV charging
evcharge: ev charging, statiq, charge zone, chargezone, ather grid, tata power ez charge, ezcharge, fortum charge, jio bp pulse, bolt charge, relux, glida

# Vehicle loan EMI | credit=none
vehicleloan: car loan, auto loan, vehicle loan, two wheeler loan, bike loan, tvs credit, mahindra finance, mahindra and mahindra financial, hero fincorp, cholamandalam, chola investment, sundaram finance, shriram transport, shriram finance, bajaj auto credit, idfc first auto, maruti finance, mmfsl, kotak prime, vehicle emi, auto emi, car emi

# Servicing & repairs
~carservice: service centre, service center, car service, bike service, garage, mechanic, workshop, gomechanic, go mechanic, carbazaar, autoexpress, car wash, carwash, valet
dealerservice: maruti suzuki service, maruti suzuki, hyundai motor service, hyundai motor, tata motors service, mahindra first choice, honda cars, toyota kirloskar, kia motors, ashok leyland, royal enfield, bajaj auto, hero motocorp, tvs motor, suzuki motorcycle, yamaha motor, ktm, ola electric service, ather energy service

# Tyres, battery & accessories
~tyres: tyre, tyres, mrf tyres, mrf, ceat, apollo tyres, jk tyre, tyre shop, amara raja, exide, exide care, battery shop, autozone

# Challans & fines
challan: challan, e challan, echallan, traffic police, traffic fine, traffic challan, parivahan fine, traffic e challan

# Registration & road tax
rto: rto, road tax, parivahan, vahan, registration certificate, driving licence, driving license, motor vehicle tax, vehicle registration, mv tax

# Doctor consultation
practo: practo, mfine, docsapp, tata health, lybrate, eka care, apollo 247, 247 apollo, apollo clinic, consultation, consultation fee, doctor fee
~clinic: clinic, polyclinic, opd, opd fee, physician, paediatric, pediatric, gynec, gynaec, dermatologist, ent clinic, ortho clinic

# Medicines & pharmacy
apollopharmacy: apollo pharmacy, apollo pharma, apollo health and lifestyle
medplus: medplus, med plus, medplus health
netmeds: netmeds, dadha pharma
onemg: 1mg, tata 1mg, 1 mg, healthkart 1mg
pharmeasy: pharmeasy, api holdings, pharm easy, docon
wellness: wellness forever, wellnessforever, frank ross
janaushadhi: jan aushadhi, janaushadhi, pmbjp
~pharmacygeneric: pharmacy, pharma, chemist, chemists, medical store, medicals, medico, drug store, druggist, medicine, medicines, dawai, dawaakhana, medi store, aushadhi

# Lab tests & diagnostics
thyrocare: thyrocare, thyro care
lalpath: dr lal path labs, lal path labs, lal pathlabs, lal path lab
metropolis: metropolis, metropolis healthcare
srl: srl diagnostics, srl limited, agilus, agilus diagnostics
redcliffe: redcliffe, redcliffe labs, healthians, orange health, tata 1mg labs, pathkind, suburban diagnostics, vijaya diagnostic, neuberg
~labgeneric: diagnostic, diagnostics, pathology, path lab, pathlab, laboratory, labs, scan centre, scan center, imaging, mri, ct scan, x ray, xray, sonography

# Hospital & surgery
apollohospital: apollo hospitals, apollo hospital, indraprastha apollo, apollo health city
fortis: fortis, fortis healthcare, fortis hospital
maxhealth: max healthcare, max hospital, max super speciality, max super specialty
manipal: manipal, manipal hospitals, manipal health
narayana: narayana health, narayana hrudayalaya, narayana
medanta: medanta, global health pvt, global health private
aster: aster dm, aster medcity, aster cmi, aster rv
kokilaben: kokilaben, kokilaben dhirubhai, lilavati, hinduja hospital, jaslok, breach candy, wockhardt hospital, ruby hall, kims hospital, yashoda hospital, sri ramachandra, amrita hospital, aiims, pgimer
rainbow: rainbow hospital, cloudnine, motherhood hospital, birla fertility, nova ivf
~hospital: hospital, hospitals, nursing home, medical centre, medical center, healthcare, surgery, surgical, icu, ambulance, blood bank

# Dental
~dental: dental, dentist, clove dental, dental clinic, orthodont, sabka dentist, dentzz

# Eye care & glasses
lenskart: lenskart, titan eye, titan eyeplus, eyeplus, specsmakers, optical, opticals, optician, eye care, eye hospital, spectacles, contact lens, vision express, sankara nethralaya, lv prasad, dr agarwals, agarwal eye

# Fitness & gym
cultfit: cult fit, cultfit, cult.fit, curefit, cure fit, cult sport
~gym: gym, gold s gym, golds gym, anytime fitness, fitness first, snap fitness, talwalkars, fitness centre, fitness center, crossfit, yoga class, zumba, fitpass, pure gym

# Spa & massage
~spa: spa, massage, o2 spa, thai spa, ayurveda spa, kerala ayurveda, kairali, panchakarma

# Salon & haircut
~salon: salon, barber, hair cut, haircut, hair salon, beauty parlour, beauty parlor, parlour, unisex salon, jawed habib, green trends, naturals salon, looks salon, lakme salon, toni and guy, bblunt, bb lunt, enrich salon, geetanjali salon, studio 11, kapils
urbancompany: urban company, urbanclap, urban clap

# Cosmetics & skincare
nykaa: nykaa, fsn e commerce, nykaa fashion, nykaa man
sephora: sephora, purplle, mamaearth, honasa consumer, plum goodness, the body shop, bath and body works, forest essentials, minimalist, wow skin, mcaffeine, sugar cosmetics, lakme, kama ayurveda, biotique, himalaya wellness, the derma co, dot and key, cult cosmetics

# Life insurance | credit=Insurance claim received
lic: lic, lic of india, life insurance corporation, lic premium, lic india, licindia
hdfclife: hdfc life, hdfc standard life, hdfc life insurance
sbilife: sbi life, sbi life insurance
iciciprulife: icici prudential life, icici pru life, icici prulife, icici prudential, icici pru
maxlife: max life, max life insurance, axis max life
bajajallianzlife: bajaj allianz life, bajaj life
tataaia: tata aia, tata aia life
pnbmetlife: pnb metlife, pnb met life, metlife
kotaklife: kotak life, kotak mahindra life, kotak life insurance
birlasunlife: aditya birla sun life insurance, absli, birla sun life insurance
canarahsbc: canara hsbc, canara hsbc life
~lifegeneric: life insurance, lic policy, endowment, ulip, term plan, term insurance, ach lic

# Health insurance | credit=Insurance claim received
starhealth: star health, star health and allied
nivabupa: niva bupa, max bupa, bupa
carehealth: care health, care health insurance, religare health
hdfcergo: hdfc ergo, hdfc ergo health, apollo munich, optima restore
manipalcigna: manipal cigna, cigna ttk, cigna
aditya_health: aditya birla health, abhi
~healthgeneric: mediclaim, health insurance, medical insurance, health policy, health premium, family floater

# Vehicle insurance | credit=Insurance claim received
acko: acko, acko general, acko insurance
digit: digit insurance, go digit, godigit, digit general
~carinsurance: car insurance, bike insurance, motor insurance, two wheeler insurance, vehicle insurance, third party insurance

# Other insurance | credit=Insurance claim received
generalinsurers: icici lombard, bajaj allianz general, tata aig, new india assurance, oriental insurance, united india insurance, national insurance, future generali, sbi general, royal sundaram, reliance general, iffco tokio, chola ms, universal sompo, zuno
policybazaar: policybazaar, policy bazaar, pb fintech, coverfox, insurancedekho, insurance dekho, turtlemint
~insurancegeneric: insurance, insurance premium, policy premium, premium payment, premium paid, general insurance, home insurance, travel insurance

# Insurance claim received | only=credit
~insuranceclaim: claim settlement, insurance claim, claim paid, claim amount, claim credit

# School fees
~schoolfee: school fee, school fees, tuition fee school, school, vidyalaya, public school, international school, convent, kendriya vidyalaya, dps, delhi public school, ryan international, eurokids, kidzee, podar, playschool, play school, preschool, montessori
~schoolbus: school bus, school van, bus fee school, transport fee

# College & university fees
~collegefee: college fee, college fees, university, university fee, institute of technology, iit, iim, bits pilani, engineering college, medical college, degree college, hostel fee, admission fee, semester fee

# Tuition & coaching
byjus: byju s, byjus, think and learn, whitehat jr, whitehat
unacademy: unacademy, sorting hat technologies
vedantu: vedantu, physics wallah, physicswallah, allen career, allen digital, aakash, aakash educational, fiitjee, resonance, motion education, career point, narayana coaching, sri chaitanya, toppr, doubtnut, testbook, adda247, byjus exam prep, vision ias, drishti ias
~tuition: tuition, tuition fee, coaching, coaching fee, classes, tutorial, tutorials, tutor

# Online courses & certifications
udemy: udemy, coursera, upgrad, simplilearn, skillshare, edx, great learning, greatlearning, linkedin learning, pluralsight, masterclass, scaler, newton school, coding ninjas, codingninjas, imarticus, jigsaw academy, datacamp, duolingo, babbel, cuemath, cuemath

# Exam & application fees
examfee: exam fee, examination fee, application fee, cbse, nta, neet, jee main, jee advanced, upsc, gate exam, cat exam, gmat, gre, ielts, toefl, pte, sat exam, cuet, ugc net, ssc, ibps, rrb, state psc, university exam, registration fee exam

# Books & stationery
~books: crossword, sapna book, oxford bookstore, landmark books, bookstore, book store, bookshop, book depot, stationery, stationers, classmate, camlin, kokuyo, staples, notebook

# Clothing
zara: zara, inditex, h m, hennes, uniqlo, marks and spencer, forever 21, only vero moda, vero moda, jack and jones, jack jones, levis, levi s, pepe jeans, wrangler, flying machine, spykar, killer jeans, u s polo, us polo assn, tommy hilfiger, calvin klein, united colors of benetton, ucb, being human, jockey, van heusen, louis philippe, peter england, allen solly, park avenue, raymond, blackberrys, colorplus, john players, indian terrain, red tape
westside: westside, trent, pantaloons, aditya birla fashion, lifestyle international, lifestyle stores, max fashion, landmark group, shoppers stop, reliance trends, trends, central mall, v mart, vmart, style union, v2 retail, vishal, brand factory, bata clothing
~ethnic: fabindia, fab india, biba, w for woman, global desi, aurelia, manyavar, vedant fashions, mohey, soch, sabyasachi, ritu kumar, tarun tahiliani, anita dongre, manish malhotra, ethnic wear, sarees, saree, silk house, textiles, boutique, tailor, tailors, drapers, readymade, garments, clothing, apparels, fashion, fashions, kurta, kids wear
myntra: myntra, myntra designs, ajio, reliance ajio, tata cliq fashion, jabong, koovs, limeroad, lime road, bewakoof, snitch, the souled store, souled store, newme, urbanic, zivame, clovia, nykd, shein, h m online
activewear: decathlon, nike, adidas, puma, reebok, under armour, skechers actualwear, fila, new balance, sports shop, sports goods, cricket shop

# Footwear
bata: bata, bata india, woodland, liberty shoes, metro shoes, mochi, campus shoes, relaxo, sparx, paragon, red chief, hush puppies, clarks, crocs, skechers, shoe shop, footwear, footwears, chappal, chappals

# Jewellery & watches
tanishq: tanishq, titan company, titan watches, caratlane, carat lane, malabar gold, malabar gold and diamonds, kalyan jewellers, joyalukkas, pc jeweller, senco gold, bluestone, blue stone, tbz, tribhovandas, pn gadgil, waman hari, sky gold, orra, giva, fossil, sonata, timex, casio, fastrack, jewellers, jewelers, jewellery, jewelry, gold jewellery, diamond, gems

# Mobiles & tablets
mobilestore: apple india, apple store, imagine store, samsung india, samsung electronics, oneplus, xiaomi, mi india, realme, oppo, vivo, nothing technology, motorola, poco, iqoo, mobile shop, mobile store, mobiles, cellular, sangeetha mobiles, poorvika, big c mobile, lot mobiles, the mobile store, mobile phones

# Computers & laptops
laptops: dell india, hp india, lenovo india, asus, acer, msi india, laptop, laptops, computers, computer shop, compucom, vedant computers, primeabgb, md computers, mdcomputers, ant pc, amazon basics

# Gadgets & accessories
croma: croma, infiniti retail, reliance digital, vijay sales, vijaysales, poorvika electronics, ezone, aditya vision, electronics, electronic, gadgets, boat lifestyle, imagine marketing, fire boltt, jbl, sony india, bose, sennheiser, logitech, anker, oraimo, belkin, gopro, canon india, nikon india

# Appliances (small)
appliances: lg electronics, whirlpool, haier, bosch home, ifb, godrej appliances, godrej and boyce, voltas, blue star, daikin, hitachi, panasonic, carrier midea, havells, philips, prestige, hawkins, butterfly, bajaj electricals, usha, crompton, orient electric, v guard, eureka forbes, pigeon, preethi, sujata, appliance, appliances, home appliances

# Home & kitchen goods
ikea: ikea, home centre, home center, home town, hometown, pepperfry, urban ladder, urbanladder, wakefit, sleepwell, kurlon, duroflex, nilkamal, godrej interio, evok, durian, hafele, king furniture, damro, furniture, furnitures, mattress, utensils, steel house, kitchenware, home decor, d mart home, magppie, bombay dyeing, d decor, fabindia home, home stop

# Books & magazines
kindle: kindle, amazon kindle, kindle unlimited, magzter, pocket fm, kuku fm, storytel, scribd, audible books

# Online marketplace orders
amazon: amazon, amazon in, amazon pay, amazon seller services, amazon retail, amzn, amzn mktp, amazonin, amazon pay india, amazon pay balance order, amazon fresh
flipkart: flipkart, flipkart internet, flipkart india, wsretail, flipkart payments, ekart logistics
meesho: meesho, fashnear, meesho technologies
snapdeal: snapdeal, shopclues, paytm mall, tata cliq, tatacliq, shopsy, indiamart, jiomart online, firstcry online, croma online, ebay, aliexpress, etsy, shopify, shopee

# Baby products & diapers
firstcry: firstcry, first cry, brainbees solutions, babyoye, babyshop, mothercare, mamy poko, pampers, huggies, himalaya baby, sebamed baby, chicco

# Toys & games
hamleys: hamleys, toys, toy shop, toys r us, funskool, lego, kidzania toys, hobby store

# Daycare & childcare
daycare: daycare, day care, creche, crèche, nanny, babysitter, child care, kidzee daycare

# Movies & shows
bookmyshow: bookmyshow, book my show, bigtree entertainment, big tree entertainment, pvr, inox, pvr inox, cinepolis, carnival cinemas, miraj cinemas, movie time, fun cinemas, cinema, cinemas, multiplex, paytm movies, ticketnew, ticket new, mukta a2, wave cinemas

# Games & gaming
gaming: steam games, steam purchase, playstation, sony interactive, xbox, microsoft xbox, nintendo, epic games, riot games, supercell, krafton, garena, dream11, dream sports, mpl, mobile premier league, games24x7, my11circle, rummycircle, a23, winzo, ludo, google play games, pubg, bgmi, free fire

# Events & concerts
~events: insider in, paytm insider, district, district by zomato, ticketmaster, townscript, eventbrite, meraevents, concert, concerts, event tickets, comedy show, standup

# Amusement parks & outings
~amusement: wonderla, imagica, adlabs, ramoji film city, kidzania, smaaash, timezone, playtime, fun city, amusement park, water park, waterpark, zoo, aquarium, museum, fun world, essel world, vgp, golden beach

# Flights
indigo: indigo, interglobe aviation, indigo airlines, 6e
airindia: air india, air india express, tata sia, airindia, vistara, tata sia airlines
spicejet: spicejet, spice jet, akasa, akasa air, snv aviation, air asia, airasia, go first, goair, alliance air, flybig, fly91
intlairlines: emirates, qatar airways, singapore airlines, lufthansa, british airways, etihad, thai airways, malaysia airlines, cathay pacific, turkish airlines, air france, klm, virgin atlantic, saudia, kuwait airways, oman air, flydubai, air arabia
~flightgeneric: airline, airlines, airways, flight, flight ticket, air ticket, airfare, airport

# Travel
makemytrip: makemytrip, make my trip, mmt, goibibo, ibibo group, cleartrip, yatra, yatra online, ixigo, le travenues, easemytrip, easy trip planners, via com, thomas cook, sotc, kesari, veena world, club mahindra, thrillophilia, travel agent, travels agency, trip, tourism

# Hotels & stays
oyo: oyo, oyo rooms, oravel stays, treebo, fabhotels, fab hotels, airbnb, booking com, bookingcom, agoda, expedia, trivago, hostel, zostel, goStops, stayvista, vista rooms, staysimple
hotelchains: taj hotels, indian hotels company, ihcl, oberoi, trident, marriott, hyatt, itc hotels, welcomhotel, lemon tree, radisson, hilton, ihg, holiday inn, ginger hotels, novotel, ibis, sarovar, leela, leela palaces, club mahindra resorts, sterling holidays, sterling resorts, mahindra holidays
~stays: resort, resorts, homestay, home stay, lodge, guest house, guesthouse, lodging, dharamshala, hotel stay, inn

# Visa, passport & forex fees
visa: vfs global, vfs, visa fee, visa fees, passport seva, passport, bls international, thomas cook forex, forex, travelex, western union, ria money, transferwise, immigration, embassy, consulate

# Video streaming
netflix: netflix, netflix com, netflix international
primevideo: amazon prime, prime video, amazon prime video, primevideo, amazon prime membership, amazon prime india
hotstar: hotstar, disney hotstar, jiohotstar, jio hotstar, star india, disney plus, disney
zee5: zee5, zee entertainment, z5x, zee5 global
sonyliv: sony liv, sonyliv, sony pictures networks, culver max
jiocinema: jiocinema, jio cinema, voot, viacom18, jio studios
otherott: alt balaji, altbalaji, apple tv, apple tv plus, discovery plus, discoveryplus, lionsgate play, sun nxt, sunnxt, hoichoi, aha video, mubi, eros now, erosnow, shemaroo, hungama play, mx player, planet marathi, addatimes
youtubepremium: youtube premium, youtubepremium, google youtube, youtube membership

# Music & audio streaming
spotify: spotify, spotify india, spotify ab
gaana: gaana, times internet gaana, jiosaavn, jio saavn, saavn, wynk, wynk music, apple music, youtube music, amazon music, audible, hungama, resso, anghami

# Cloud, software & apps
icloud: icloud, apple com bill, apple services, apple com, itunes, app store, apple bill, apple india services
googleone: google one, google storage, google play, google play store, google workspace, google gsuite, g suite, google cloud, googleplay, google india digital, google commerce
microsoft: microsoft, microsoft 365, microsoft ireland, microsoft india, office 365, onedrive, xbox live
adobe: adobe, adobe systems, adobe creative cloud, creative cloud, canva, canva pty, notion, notion labs, zoom, zoom video, dropbox, evernote, slack, atlassian, jira, github, gitlab, figma, linear, asana, trello, monday com, airtable, 1password, lastpass, nordvpn, expressvpn, surfshark, protonvpn, proton ag, mcafee, norton, quick heal, kaspersky, bitdefender, avast
~hosting: amazon web services, aws, digitalocean, digital ocean, linode, vultr, heroku, vercel, netlify, cloudflare, godaddy, go daddy, namecheap, hostinger, bigrock, bluehost, hostgator, resellerclub, znetlive, domain, domains, hosting, web hosting

# AI tools & services
openai: openai, open ai, chatgpt, chat gpt, anthropic, claude, claude ai, midjourney, perplexity, github copilot, copilot, grammarly, jasper, replit, cursor, cursor ai, mistral, xai, stability ai, elevenlabs, runway, character ai

# News & magazines
~news: the hindu, kasturi and sons, times internet, times of india, economic times, hindustan times, hindustan media, indian express, mint, livemint, hindu businessline, business standard, bloomberg, financial times, wall street journal, nytimes, new york times, washington post, the ken, the economist, medium, substack, newspaper, newspapers, magazine, dainik, dainik bhaskar, amar ujala, malayala manorama, mathrubhumi, eenadu, sakshi, lokmat, loksatta, anandabazar, news subscription

# Memberships & clubs
~membership: membership, club membership, annual membership, linkedin premium, linkedin, tinder, bumble, hinge, shaadi com, jeevansathi, bharatmatrimony, matrimony, naukri premium, tinder gold, hotstar vip, amazon prime annual

# Charity & donations
donation: donation, donations, give india, giveindia, goonj, akshaya patra, cry india, helpage india, pm cares, pmcares, pmnrf, prime minister national relief, ketto, milaap, impact guru, impactguru, smile foundation, unicef, wwf india, greenpeace, ngo, foundation donation, charity, charitable trust, sewa, seva trust, orphanage, old age home, blind school, relief fund, covid relief, cm relief fund, crowdfunding

# Religious offerings & temple
temple: temple, mandir, tirumala tirupati, ttd, tirupati balaji, shirdi, shri sai baba sansthan, siddhivinayak, vaishno devi, shri mata vaishno devi, iskcon, gurudwara, gurdwara, church, dargah, jagannath, puri temple, kashi vishwanath, somnath, mahalakshmi, ram mandir, ayodhya, kedarnath, badrinath, ambaji, dwarkadhish, sabarimala, guruvayur, padmanabhaswamy, meenakshi, trust temple, puja, pooja, prasad, prasadam, havan, yajna

# Gifts for family & friends
~gifts: gift, gifts, gift card, gift voucher, ferns n petals, ferns and petals, fnp, igp, giftcart, archies, flowers, florist, bouquet, flower shop, floweraura gifts, bloomsky

# Weddings & celebrations
~wedding: wedding, wedding hall, banquet, banquet hall, marriage hall, caterer wedding, wedsafe, shaadisaga, wedmegood, event management, decorators, tent house, mehendi, mehndi, photographer, photography, photo studio

# Pet supplies
~pets: heads up for tails, headsupfortails, supertails, super tails, petsy, zigly, drools, royal canin, pedigree, whiskas, pet shop, pet store, petco, pet care, pet clinic, veterinary, vet, kennel

# Credit card bill payment
creditcardbill: credit card payment, credit card bill, credit card bill payment, cc payment, ccpayment, cc bill, cc bill payment, card bill payment, cardbill, credit card autopay, cc autopay, card payment received, payment received thank you, payment thank you, bbps payment received, billdesk cc, ccbp, cred, cred club, cred app, sbi card, sbi cards, sbi cards and payment, sbi card payment, american express, amex, axis bank card payment, hdfc card payment, icici card payment, kotak card payment, indusind card payment, au card payment, rbl card payment, yes bank card payment, standard chartered card payment, citi card payment, hsbc card payment, idfc card payment, federal card payment, onecard, one card, slice card, uni cards, uni card, niyo card, fi card, jupiter card, lazypay payment, simpl payment, simpl pay

# Between my accounts
~selftransfer: self transfer, own account transfer, own account, transfer to self, trf to self, to self, own acct, sweep in, sweep out, fd sweep, auto sweep, flexi sweep, sweep transfer, between accounts, internal transfer, funds transfer own, mmt self

# Wallet top-up
wallet: paytm wallet, phonepe wallet, amazon pay balance, amazon pay wallet, mobikwik, mobikwik wallet, freecharge, freecharge wallet, airtel money, ola money, wallet top up, wallet topup, add money, add money wallet, load money, money added to wallet, jio money, jiomoney, paytm add money, wallet recharge, wallet load, gift card load, simpl, lazypay

# Personal loan EMI | credit=none
lenders: bajaj finance, bajaj finserv, bajaj finance limited, bajfinance, bfl, hdb financial, hdbfs, hdb financial services, tata capital, tata capital financial, fullerton india, poonawalla fincorp, magma fincorp, kreditbee, krazybee, moneytap, zest money, zestmoney, early salary, earlysalary, navi finserv, navi technologies, moneyview, money view, indiabulls consumer, dhani, cashe, stashfin, mpokket, olyv, smartcoin, fibe, paysense, lendingkart, flexiloans, capital float, indifi, aye finance, protium, finnable, ring finance, nira, buddy loan, kissht, onecard emi, hero fincorp loan, home credit, ttk, iifl finance, muthoot finance, manappuram, manappuram finance, gold loan, loan against property, lap emi, loan against securities

# Loan EMI | credit=none
~emigeneric: emi, loan emi, emi debit, emi payment, loan repayment, loan instalment, loan installment, instalment, installment, ach loan, nach emi, nach loan, loan account, loan ac, loan a c, repayment, personal loan, pl emi, consumer loan, easy emi

# Home loan EMI | credit=none
homeloan: home loan, housing loan, housing finance, hdfc ltd, hdfc limited, lic housing finance, lichfl, pnb housing, pnb housing finance, can fin homes, indiabulls housing, dhfl, piramal finance, piramal capital, tata capital housing, bajaj housing finance, aditya birla housing, sbi home loan, hdfc home loan, icici home finance, gruh finance, aavas, aavas financiers, aptus, repco home finance, home first finance, aadhar housing, vastu housing, sundaram home finance, bandhan home, ugro, home loan emi, housing emi, mortgage

# Education loan EMI | credit=none
~eduloan: education loan, edu loan, avanse, credila, auxilo, incred, incred financial, hdfc credila, student loan, vidya lakshmi, vidyalakshmi

# Credit card EMI | credit=none
cardemi: card emi, cc emi, emi conversion, credit card emi, emi on card, flexipay, smartemi, smart emi, no cost emi, ncemi

# Savings account interest | only=credit
~intcredit: int pd, int paid, int cr, int credit, interest paid, interest credit, interest credited, credit interest, interest on savings, savings interest, sb int, sb interest, sb int pd, int pd, int on sb, quarterly interest, monthly interest, interest earned, int pd till, int pd qtr, interest capitalised

# Fixed deposit interest | only=credit
~fdinterest: fd interest, fd int, interest on fd, tdr interest, tdr int, interest on tdr, term deposit interest, deposit interest, rd interest, interest on rd, maturity interest

# Dividends | only=credit
~dividend: dividend, dividends, final dividend, interim dividend, ach c dividend, cdsl dividend, nsdl dividend, iccl dividend, dividend credit, dividend payout, div payout, equity dividend

# Salary | only=credit
~salary: salary, salary credit, sal cr, sal credit, salary for, monthly salary, payroll, pay roll, wages, stipend, salary payment, sal for, salary of, cts salary, gross salary, net salary, salary transfer, neft salary, imps salary, ach salary, direct credit salary

# Bonus & incentives | only=credit
~bonus: bonus, annual bonus, incentive, incentives, variable pay, performance bonus, joining bonus, retention bonus, diwali bonus, commission credit

# Reimbursements | only=credit
~reimburse: reimbursement, reimbursements, expense claim, expense reimbursement, travel claim, medical reimbursement, claim reimbursement, reimb, tour claim, lta reimbursement, mobile reimbursement

# Cashback & rewards | only=credit
~cashback: cashback, cash back, reward points, rewards, reward credit, cashback credit, promo credit, referral bonus, referral reward, scratch card, gpay reward, cred coins cashback, welcome bonus credit, gift credit

# Tax refund | only=credit
~taxrefund: income tax refund, itr refund, tax refund, refund from income tax, cbdt refund, it refund, refund income tax, itd refund, cpc refund, tin nsdl refund, itdtax refund

# Pension | only=credit
~pension: pension, pension credit, ppo, epfo pension, pension payment, family pension, nps pension, pension for, pension from

# Subsidy & DBT | only=credit
~dbt: dbt, direct benefit transfer, lpg subsidy, pahal, pm kisan, pmkisan, subsidy, govt subsidy, scholarship credit, mgnrega, nrega, ujjwala, ayushman, ration subsidy, kisan samman

# House rent received | only=credit
~rentreceived: rent received, rental income, rent from tenant, tenant rent, rent credit, rent for flat received

# House rent | credit=House rent received
~rent: rent, house rent, flat rent, rent payment, monthly rent, pg rent, room rent, rent for, rent of, nobroker rent, no broker rent, nobroker, no broker, nestaway, rental, landlord, owner rent, shop rent, office rent, rent paid, advance rent, security deposit rent
cred_rent: cred rent, magicbricks rent, housing rent, paytm rent, phonepe rent, redgirraffe, red giraffe, rentomojo, rento mojo, furlenco, rent a

# Society maintenance & charges
~society: society maintenance, maintenance charges, maintenance, sinking fund, apartment association, mygate, my gate, nobrokerhood, no brokerhood, apnacomplex, apna complex, society charges, housing society, cooperative housing society, chs, rwa, residents welfare, flat maintenance, association dues, water and maintenance, club house charges

# Maid & cleaning
~maid: maid, house help, domestic help, cook salary, driver salary, servant, cleaning lady, househelp, helper salary, maid salary

# Property & municipal tax
propertytax: property tax, house tax, municipal tax, municipal corporation, bbmp, bruhat bengaluru, mcgm, bmc property, pmc property, pune municipal, greater chennai corporation, gcc property, nagar nigam, ghmc, mcd property, amc ahmedabad, smc surat, municipal property, nagar palika, gram panchayat, panchayat tax, ward office, urban local body, ulb

# Income tax | credit=Tax refund
incometax: income tax, incometax, income tax dept, income tax department, itns 280, challan 280, tin nsdl, nsdl tin, cbdt, tds, self assessment tax, oltas, eportal incometax, e filing, income tax payment, it dept, itd, tds payment, itr payment, tax payment income, direct tax

# Advance tax
advancetax: advance tax, adv tax, advance income tax, itns 280 advance, advance tax payment, advtax

# GST payments
gstpay: gst payment, gstn, gst portal, cbic, gst challan, gst pmt, goods and services tax, gstin payment, gst deposit, igst payment, cgst payment, sgst payment, gst liability, pmt 06, gst return payment

# Professional tax
ptax: professional tax, ptax, pt payment, prof tax, profession tax, professional tax payment, mpt, pt challan

# Other taxes & duties
stampduty: stamp duty, e stamp, estamp, shcil, stock holding estamp, sdms, registration charges, sub registrar, sub registrar office, igrs, igrsup, stamps and registration, court fee, customs duty, excise duty, import duty

# GST on charges
~gstcharges: igst, cgst, sgst, gst, gst on charges, gst on sms, gst on fee, gst on card, gst on interest, gst chrgs, gst chgs, gst 18, gst18, gst at 18, service tax, s tax, gst on atm, gst on amc, gst on annual fee, gst levied

# Bank charges
bankcharges: sms charges, sms charge, sms alert, sms alert charges, sms chg, sms chgs, amc charges, annual maintenance charges, debit card annual fee, dc amc, debit card fee, atm card fee, card amc, min bal charges, minimum balance charges, min balance, nmaab, non maintenance of minimum balance, nmab, average balance charges, avg bal charges, service charge, service charges, processing fee, processing charges, folio charges, ecs return charges, ecs return, cheque return charges, chq return charges, chq ret chg, cheque return, chq bounce, cheque bounce, imps charges, imps chg, neft charges, rtgs charges, upi charges, statement charges, chq book charges, cheque book charges, chequebook, demand draft charges, dd charges, dd commission, locker rent, locker charges, bank charges, bank charge, banking charges, acct maintenance, account maintenance, account keeping, ledger fee, ledger folio, card replacement, duplicate statement, sms banking, mobile banking charges, net banking charges, debit card issuance, instaalert, insta alert, ftf charges, balance enquiry, mini statement charges

# Credit card fees & interest
cardfees: finance charges, finance charge, fin chg, interest charged, interest on card, card interest, annual fee, annual card fee, joining fee, card fee, card fees, over limit fee, overlimit fee, cash advance fee, forex markup, dcc markup, markup fee, fuel surcharge, card renewal fee, add on card fee, revolving interest, interest retail, interest cash, card membership fee, membership fee card, convenience fee, convenience fees

# Late payment fees
latefee: late payment fee, late payment fees, late fee, late fees, late payment charges, late charges, penalty charges, penal charges, penal interest, penalty interest, overdue charges, delayed payment, dishonour charges, default charges, lpf

# ATM & cash handling charges
atmfees: atm charges, atm fee, atm fees, atm withdrawal charges, atm txn fee, atm transaction charges, excess atm, atm txn chg, atm wdl charges, non home atm, other bank atm charges, cash handling charges, cash deposit charges, cdm charges, cash txn charges, nfs charges, atm interchange, atm decline

# Forex & remittance fees
forexfee: remittance charges, wire transfer fee, swift charges, outward remittance, inward remittance, lrs charges, tcs on lrs, forex charges, foreign currency charges, cross currency markup, international transaction fee, intl txn fee, forex card load fee, swift transfer, telegraphic transfer, tt charges

# Brokerage & demat charges
~brokerage: brokerage, brokerage charges, demat, demat charges, demat amc, demat account charges, cdsl charges, nsdl charges, cdsl, nsdl, dp charges, depository charges, transaction charges demat, stt, securities transaction tax, sebi turnover, stamp duty demat, ipft, exchange charges, call and trade, account opening charges, pledge charges, dp amc, annual maintenance demat

# Mutual funds & SIP | credit=none
mfs: sip, sip debit, sip payment, mf sip, mutual fund, mutual funds, mf purchase, mf investment, bse star mf, bsestarmf, bse star, nse mf, nsemf, nse nmf, iccl, indian clearing corporation, nach sip, ach sip, mf lumpsum, lumpsum investment, hdfc mutual fund, hdfc amc, hdfc asset management, sbi mutual fund, sbi funds management, sbi mf, icici prudential mutual, icici prudential amc, icici prudential asset, axis mutual fund, axis asset management, axis mf, kotak mahindra amc, kotak mutual fund, kotak mf, nippon india, nippon life india, reliance mutual, aditya birla sun life amc, absl amc, birla sun life mutual, uti mutual fund, uti amc, uti asset management, dsp mutual, dsp investment managers, mirae asset, franklin templeton, tata mutual fund, tata asset management, hsbc mutual fund, invesco mutual, invesco asset, edelweiss mutual, edelweiss amc, motilal oswal amc, motilal oswal asset, parag parikh, ppfas, quant mutual, quant money, canara robeco, sundaram mutual, sundaram asset, baroda bnp, baroda bnp paribas, lic mutual fund, lic mf, navi mutual fund, navi amc, bandhan mutual, bandhan amc, idfc mutual, pgim india, kuvera, coin by zerodha, zerodha coin, et money, etmoney, groww, groww invest, groww invest tech, paytm money, mymoney, scripbox, fisdom, mintwalk, indmoney, ind money, smallcase, bajaj finserv amc, whiteoak, helios, bank of india mutual, boi axa, itiorf, jm financial mutual, trust mutual, old bridge, union mutual, union asset, samco mutual, taurus mutual, mahindra manulife, zerodha fund house, sbi magnum, hdfc flexi cap, nifty bees, niftybees, index fund, elss, tax saver fund, liquid fund, debt fund

# Stocks & ETFs | credit=none
~brokers: zerodha, zerodha broking, upstox, rksv securities, rksv, angel one, angel broking, 5paisa, 5 paisa, hdfc securities, icici securities, icici direct, kotak securities, sharekhan, motilal oswal financial, motilal oswal securities, stockholding, stock holding corporation, fyers, edelweiss securities, nuvama, iifl securities, geojit, religare broking, axis securities, sbi securities, sbicap securities, anand rathi, kunvarji, finvasia, shoonya, alice blue, samco securities, mstock, m stock, tradebulls, share india, ipo, ipo application, ipo allotment, ipo mandate, share application, nse clearing, bse clearing, icclltd, trading account, shares purchase, equity purchase, buy shares, stock purchase, cash market, fno, margin funds, margin transfer, fund transfer broker

# Fixed deposits | credit=none
~fdbooking: fixed deposit, fd booking, fd opening, fd open, fd creation, term deposit, tdr, tdr booking, fd renewal, fd premature, fd a c, fd account, bajaj finance fd, bajaj fd, shriram fd, mahindra finance fd, hdfc fd, sbi fd, icici fd, axis fd, kotak fd, post office td, time deposit, fd

# Recurring deposits | credit=none
~rdinstall: recurring deposit, rd installment, rd instalment, rd inst, rd instalment, rd payment, rd deposit, rd a c, rd account, post office rd, rd booking

# PPF | credit=none
ppf: ppf, public provident fund, ppf deposit, ppf contribution, ppf account, ppf a c, ppf acct, ppf sbi

# EPF & VPF | credit=none
epf: epfo, epf, vpf, provident fund contribution, epf contribution, voluntary provident fund, employee provident fund, pf contribution, pf transfer, pf withdrawal, epf passbook

# NPS | credit=none
nps: nps, national pension, national pension system, npstrust, nps trust, protean egov, protean, cra nps, kfintech nps, kfin nps, nps tier 1, nps tier 2, nps contribution, nps subscriber, nsdl cra, central recordkeeping agency, nps lite, atal pension, apy, atal pension yojana

# Digital gold | credit=none
digitalgold: digital gold, safegold, safe gold, augmont, mmtc pamp, mmtc, jar app, jar, gullak, gold etf, goldbees, gold bees, phonepe gold, paytm gold, googlepay gold, gold purchase, gold coin, gold bar, gold bars, silver coin, silver bars, silver etf, silverbees, gold sip, gold savings, goldmoney, caratlane gold, bullion

# Sovereign gold bonds | credit=none
sgb: sgb, sovereign gold bond, sovereign gold bonds, rbi sgb, rbi gold bond, gold bond

# Bonds & debentures | credit=none
bonds: bond, bonds, wint wealth, grip invest, grip, bondbazaar, bond bazaar, goldenpi, golden pi, ncd, debenture, debentures, tax free bond, rbi retail direct, retail direct, g sec, gsec, treasury bill, t bill, floating rate savings bond, rbi bonds, rbi floating, corporate bond, sovereign bond, bond purchase

# Crypto | credit=none
crypto: coindcx, wazirx, coinswitch, coinswitch kuber, mudrex, binance, bitbns, zebpay, giottus, unocoin, bitcoin, ethereum, crypto, cryptocurrency, coinbase, kraken, bybit, okx, bitget, kucoin, crypto exchange

# Cash withdrawal | credit=none
~atmcash: atm cash, cash withdrawal, cash wdl, atm wdl, atm withdrawal, atw, nfs cash, nfs wdl, nfs, cash at pos, cash withdrawn, atm cash wdl, cash wd, cashwd, cash w d, cash withdrawl, self withdrawal, withdrawal self, by cheque self, cheque self, self cheque, cash paid, cash chq, atm txn, atm debit, atm w d, atm transaction

# Fines & penalties
~fines: fine, fines, penalty, penalties, fine paid, penalty paid, challan penalty, library fine, court fine


# Marketing & advertising
adspend: google ads, google adwords, adwords, facebook ads, facebook india, meta ads, meta platforms, instagram ads, linkedin ads, twitter ads, x corp, taboola, outbrain, bing ads, microsoft ads, ads, advertising, advertisement, marketing, hoarding, flex printing, banners

# Professional fees
~profees: ca fees, chartered accountant, ca firm, advocate, lawyer, legal fees, law firm, audit fees, auditor, company secretary, cs fees, consultant fees, consulting fees, legal charges, notary, notary fees, solicitor, attorneys, associates llp, and associates, taxation consultant, tax consultant, gst consultant, itr filing, cleartax, clear tax, taxspanner, tax spanner, quicko, tax2win, myitreturn, filing fee, roc filing, mca filing, trademark filing, legalwiz, vakilsearch, vakil search, indiafilings, india filings, legal zoom

# Office supplies
~officesupplies: office supplies, office stationery, printing, xerox, photocopy, photocopies, print shop, flipkart commercial, amazon business, staples india, officemart, office depot, paper, printer cartridge, toner

# Shipping & logistics
~logistics: logistics, cargo, freight, transporters, transport company, packers and movers, packers movers, movers, relocation, agarwal packers, vrl logistics, safexpress, rivigo, blackbuck, lorry, truck, trucking, warehousing, warehouse, shipping, shiprocket shipping

# Software & tools
saastools: tally, tally solutions, zoho, zoho corp, freshworks, freshdesk, quickbooks, intuit, xero, hubspot, mailchimp, sendgrid, twilio, postman, jetbrains, sketch, miro, loom, calendly, gsuite business, gitlab inc, sentry, datadog, new relic, mongodb, supabase, firebase, auth0, okta, bubble io, webflow, wix, squarespace, wordpress, automattic, shopify subscription

# Parents' monthly support
~parentsupport: parents, mom, dad, mother, father, papa, mummy, amma, appa, maa, money to parents, sent to parents


# Fast food
wendys: wendy s, wendys
krispykreme: krispy kreme
cinnabon: cinnabon
chowman: chowman
jumboking: jumbo king, jumboking
momoking: momo king
bakingo: bakingo

# Cafes & coffee
teapost: tea post
chaibar: chai bar, chai thela, chaiwallah

# Electricity
jbvnl: jbvnl, jharkhand bijli
cspdcl: cspdcl, chhattisgarh state power
bihardiscom: nbpdcl, sbpdcl, bihar bijli
dnhpower: dnhpdcl, dnh power
goaelectric: goa electricity, goa electricity department
kptcl: kptcl, karnataka power
tpwest: mpez, mp paschim
assampower: apdcl, assam power
jkpdd: jkpdd, kashmir power, jkpdcl
uttarakhand: upcl, uttarakhand power

# Internet & broadband
netplus: netplus, netplus broadband
sifybb: sify, sify broadband, ortel, i2e1

# Taxi & ride hailing
yulu: yulu, bounce bike, vogo
zoomcar: zoomcar, zoom car, revv, drivezy, myles, getaround

# Travel
tripcom: trip com, skyscanner, kayak, lastminute, holidayiq, headout

# Clothing
zudio: zudio
gocolors: go colors, gocolors, libas, cotton king, cottonking
nalli: nalli silks, nalli, pothys, chennai silks, kalamandir, kala mandir, rmkv, kumaran silks

# Doctor consultation
medibuddy: medibuddy, pristyn care, even healthcare, dr batra s, batras, kaya clinic, vlcc

# Life insurance | credit=Insurance claim received
otherlife: reliance nippon life, nippon life insurance, shriram life, bharti axa life, ageas federal, ageas, indiafirst life, indiafirst, edelweiss life, exide life, pramerica life, aegon life, aviva life, sahara life, bajaj finserv life

# Online courses & certifications
knowledgehut: knowledgehut, edureka, intellipaat, nptel, learnbay, internshala, geeksforgeeks, geeks for geeks, leetcode, codechef, hackerrank, interviewbit

# Video streaming
tataplaybinge: tata play binge, binge

# Groceries
modernbazaar: modern bazaar, modern bazar, mohan meakin, bigbasket daily

# Petrol
pumps: reliance petrol pump, hp petrol pump, iocl petrol pump, indian oil petrol pump, bharat petroleum pump

# Medicines & pharmacy
pharma2: guardian pharmacy, medlife, truemeds, dawaa dost, dawaadost, generic aadhaar, zeno health, mediplus

# Lab tests & diagnostics
lab2: apollo diagnostics, max lab, unipath, aarthi scans

# Hospital & surgery
hosp2: sir ganga ram, ganga ram hospital, bombay hospital, wockhardt, sunrise hospital, gleneagles, columbia asia, sakra, sparsh hospital, kmc hospital

# Fitness & gym
fit2: fittr, healthifyme, healthify me

# Cosmetics & skincare
beauty2: tira beauty, swiss beauty, maybelline, loreal, l oreal, garnier, nivea, lotus herbals, ponds, pond s, olay, neutrogena, cetaphil

# Appliances (small)
appl2: sleepyhead, ao smith, a o smith, livpure, faber, glen appliances, hindware

# Quick commerce orders
qc2: swiggy genie, bigbasket bbnow

# Charity & donations
charity2: bharat sevashram, ramakrishna mission, art of living, isha foundation, brahma kumaris, belur math, chinmaya mission, sai baba trust

# Religious offerings & temple
temple2: iskcon temple, hare krishna, balaji temple, mahalaxmi temple, kali temple, hanuman mandir, shiv mandir, jain temple, derasar, gurudwara sahib, golden temple, harmandir sahib

# Mutual funds & SIP | credit=none
mf2: sip mandate, nach mandate sip, mf mandate, bse mandate, upi mandate sip, icici prudential mutual fund, icici pru mutual fund, icici pru mf, icici prudential mf, icici pru amc, hdfc life mutual

# Movies & shows
cinema2: pvr cinemas, inox leisure, inox movies, cinepolis india, pvr ltd

# Hotels & stays
hotel2: fern hotels, the park hotels, apeejay, sarovar hotels, vivanta, gateway hotel, clarks inn, zostel homes, backpackers, bunk stay

# Subsidy & DBT | only=credit
~dbt2: mgnrega wages, nrega wages, old age pension, widow pension

# Bank charges
bank2: sms banking charges, debit card amc, atm card amc, rupay card fee, visa card fee, mastercard fee, mpin charges

# Mobiles & tablets
mobile2: reliance digital mobile, sangeetha, poorvika mobiles, big c, lot mobile, mobile world

# Gadgets & accessories
gadget2: pai international, bajaj electronics, jumbo electronics, sharaf dg, lulu electronics, ezone electronics

# Books & stationery
book2: higginbothams, higginbotham, odyssey, rupa publications, penguin, scholastic, arihant, mcgraw hill, pearson, cengage

# Taxi & ride hailing
cab2: cabs india, taxi stand, ola outstation, uber go, uber moto

# Pet supplies
pet2: pets world, petcare, the pet store

# Cafes & coffee
thirdwave2: third wave, third wave roasters
sleepyowl: sleepy owl, sleepy owl coffee

# Fast food
ovenstory: ovenstory

# Maid & cleaning
housejoy: housejoy, house joy

# Cloud, software & apps
truecaller: truecaller

# Home & kitchen goods
kitchen2: milton, tupperware, cello world, cello, borosil, signoraware, nayasa

# Gadgets & accessories
noisewear: gonoise, nexxbase, noise smartwatch
dyson: dyson india, dyson technology
`;

/** Categories of the transfer kind: money moves, nothing is earned or spent, so both directions stay there. */
const TRANSFERS = new Set(CATEGORY_CATALOGUE.filter((n) => n.kind === "transfer").map((n) => n.name));

interface Section {
  category: string;
  credit: string | null;
  only: "debit" | "credit" | null;
  generic: boolean;
}

/** One normal form for everything compared: lower case, letters and digits only, single spaces, padded. */
export function normaliseText(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
}

const parseSection = (line: string): Section => {
  const [name, ...flags] = line
    .slice(1)
    .split("|")
    .map((p) => p.trim());
  const sec: Section = { category: name as string, credit: "Purchase refunds", only: null, generic: false };
  for (const f of flags) {
    if (f === "generic") sec.generic = true;
    else if (f.startsWith("credit=")) sec.credit = f.slice(7) === "none" ? null : f.slice(7);
    else if (f === "only=credit") sec.only = "credit";
    else if (f === "only=debit") sec.only = "debit";
  }
  return sec;
};

interface CompiledAlias {
  entry: MerchantEntry;
  text: string;
  prefix: boolean;
  len: number;
}

function compile(): { entries: MerchantEntry[]; aliases: CompiledAlias[] } {
  const entries: MerchantEntry[] = [];
  const aliases: CompiledAlias[] = [];
  let sec: Section | null = null;
  for (const raw of TABLE.split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      sec = parseSection(line);
      continue;
    }
    if (!sec) throw new Error(`merchant dictionary: entry before any header: ${line}`);
    const colon = line.indexOf(":");
    const rawKey = line.slice(0, colon).trim();
    const weak = rawKey.startsWith("~");
    const key = weak ? rawKey.slice(1) : rawKey;
    const words = line
      .slice(colon + 1)
      .split(",")
      .map((w) => w.trim())
      .filter((w) => w !== "");
    const entry: MerchantEntry = {
      key,
      category: sec.only === "credit" ? null : sec.category,
      credit:
        sec.only === "credit"
          ? sec.category
          : sec.only === "debit"
            ? null
            : sec.credit === "Purchase refunds" && TRANSFERS.has(sec.category)
              ? sec.category
              : sec.credit,
      generic: sec.generic || weak,
      aliases: [],
    };
    for (const w of words) {
      const prefix = w.endsWith("*");
      const text = normaliseText(w.replace(/\*$/, "")).trimEnd() + (prefix ? "" : " ");
      if (text.trim().length < 2) continue;
      entry.aliases.push(text.trim());
      aliases.push({ entry, text, prefix, len: text.trim().length });
    }
    entries.push(entry);
  }
  return { entries, aliases };
}

const COMPILED = compile();
export const MERCHANT_ENTRIES: readonly MerchantEntry[] = COMPILED.entries;

export interface MerchantHit {
  entry: MerchantEntry;
  alias: string;
}

// A whole-word spelling (" swiggy instamart ") can only match if its first word is a word of the text, so the
// spellings are indexed by their first word. A prefix spelling (" pvr*") can start any word, so it is always checked.
const BY_FIRST_WORD = new Map<string, number[]>();
const PREFIX_SPELLINGS: number[] = [];
COMPILED.aliases.forEach((a, i) => {
  if (a.prefix) {
    PREFIX_SPELLINGS.push(i);
    return;
  }
  const first = a.text.trim().split(" ")[0] as string;
  const list = BY_FIRST_WORD.get(first);
  if (list) list.push(i);
  else BY_FIRST_WORD.set(first, [i]);
});

/**
 * The brand a narration names, if any. `text` is anything: it is normalised here. Brands beat generic words; among
 * brands the longest spelling wins; among equals the first written wins.
 */
export function findMerchant(text: string): MerchantHit | null {
  const hay = normaliseText(text);
  if (hay.trim() === "") return null;
  // the same spellings in the same order as a scan of the whole table, so the same one wins a tie
  const candidates = new Set(PREFIX_SPELLINGS);
  for (const word of new Set(hay.trim().split(" "))) {
    for (const i of BY_FIRST_WORD.get(word) ?? []) candidates.add(i);
  }
  return pick(hay, [...candidates].sort((x, y) => x - y).map((i) => COMPILED.aliases[i] as CompiledAlias));
}

/** The reference reading: every spelling in the table, in order. findMerchant must always agree with it (tested). */
export function findMerchantByScan(text: string): MerchantHit | null {
  const hay = normaliseText(text);
  if (hay.trim() === "") return null;
  return pick(hay, COMPILED.aliases);
}

function pick(hay: string, spellings: readonly CompiledAlias[]): MerchantHit | null {
  let best: { a: CompiledAlias; rank: number } | null = null;
  for (const a of spellings) {
    if (!hay.includes(a.text)) continue;
    // a spelling must start on a word boundary (the padded text guarantees it for whole words)
    const rank = (a.entry.generic ? 0 : 1000) + a.len;
    if (!best || rank > best.rank) best = { a, rank };
  }
  return best ? { entry: best.a.entry, alias: best.a.text.trim() } : null;
}

/**
 * The brand a UPI handle names, when the handle is the start of a brand's KEY ("zoma@ybl" is Zomato, "swig@ybl" is
 * Swiggy). Keys are the brand identifiers, so "swiggy instamart" (its own key) is not picked for "swig". The handle must
 * be at least four letters. When several brands share the start, the handle only counts if they all agree on where the
 * money goes ("reliance" is a retailer, a petrol pump and a phone company, so it names none of them).
 */
export function findMerchantByHandle(handle: string): MerchantHit | null {
  const h = handle.toLowerCase().replace(/[^a-z]/g, "");
  if (h.length < 4) return null;
  // a spelling written out in full ("bharti airtel" is "bhartiairtel") is the brand itself
  const spelled = COMPILED.aliases.find((a) => !a.entry.generic && a.text.trim().replace(/\s+/g, "") === h);
  if (spelled) return { entry: spelled.entry, alias: spelled.text.trim() };
  const matches = MERCHANT_ENTRIES.filter((e) => !e.generic && e.key.startsWith(h));
  if (matches.length === 0) return null;
  const exact = matches.find((e) => e.key === h);
  if (exact) return { entry: exact, alias: exact.key };
  if (new Set(matches.map((e) => e.category)).size > 1) return null;
  const entry = [...matches].sort((a, b) => a.key.length - b.key.length)[0] as MerchantEntry;
  return { entry, alias: entry.key };
}

// words a business adds to its brand in a handle ("amazonpay", "swiggyindia"); a person's initial does not qualify
const BRAND_SUFFIX = new Set(["pay", "india", "online", "store", "shop", "app", "care", "pvt", "ltd", "in", "official"]);

/**
 * True when a handle is the same brand as an entry, by its key or by any spelling of it: equal, the handle a start of
 * the spelling ("zoma" for "zomato", "countrydelig" for "country delight"), or the spelling followed by a business word
 * ("amazonpay" for "amazon"). "amulp" is not Amul: "p" is not a business word.
 */
export function handleIsBrand(handle: string, entry: MerchantEntry): boolean {
  const h = handle.toLowerCase().replace(/[^a-z]/g, "");
  if (h.length < 4) return false;
  return [entry.key, ...entry.aliases].some((spelling) => {
    const k = spelling.toLowerCase().replace(/[^a-z]/g, "");
    if (k.length < 4) return false;
    if (h === k || k.startsWith(h)) return true;
    return h.startsWith(k) && BRAND_SUFFIX.has(h.slice(k.length));
  });
}
