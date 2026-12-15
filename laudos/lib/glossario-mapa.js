// Mapa de temas das Notas Laudos (página > tema > alteração). Só conhecimento geral: nenhum dado ou frase de laudo aqui.
// Uma linha por nó, recuo de 2 espaços = filho:  id | Nome | termos (regex sobre o texto sem acento, minúsculo)
// "~" antes dos termos = genérico: só vale se nenhum nó específico reconheceu a frase.
// O id é permanente (as correções e a IA apontam para ele): pode mudar nome, lugar e termos, nunca o id.
// Regra do nome: nunca presume diagnóstico mais grave que o do laudo; o descritivo fica separado do diagnóstico (ex.: ln-necro x ln-meta, focos-sb x microangio).
// Referências da organização: OMS SNC 2021; currículo ASNR (encéfalo, cabeça e pescoço); espaços cervicais profundos
// (NBK554341); osso temporal por compartimento (Juliano, Radiology 2013); Fazekas, Fisher, ASPECTS, NASCET, TI-RADS.
export const MAPA = String.raw`
cr | Crânio
  cr-isq | Isquemia
    avc-agudo | AVC isquêmico agudo e recente | (?:isquemi\w*|insult\w*|infart\w*|avc\w*|lesao isquemica|evento isquemico)[^,]{0,60}(?:agud|recent|hiperagud)|(?:agud|recent)\w*[^,]{0,30}(?:isquemi|infart|insulto)|\bavci\b|edema citotoxico|isquemia aguda
    avc-subagudo | AVC subagudo, necrose laminar e transformação hemorrágica | (?:isquemi\w*|insult\w*|infart\w*|avc\w*)[^,]{0,50}subagud|subagud\w*[^,]{0,30}(?:isquemi|infart|insulto)|necrose (?:cortical )?laminar|transformacao hemorragica
    avc-sinais | Sinais precoces na TC (artéria hiperdensa, perda da diferenciação) | sinal da corda|arteria (?:cerebral )?(?:media |basilar )?hiperdens|hiperdens\w*[^,]{0,30}arteria (?:cerebral|basilar)|perda da diferenciacao|apagamento (?:do|da|dos)[^,]{0,25}(?:insul|nucleo|lentiform)|hiperdens\w*[^,]{0,50}(?:segmento m\d|m1|m2)
    avc-antigo | Sequela encefálica: infarto antigo, encefalomalácia e gliose | encefalomalac|(?:sequela\w*|antig\w*|cronic\w*|previ[oa]s?|pregress\w*)[^,]{0,45}(?:insulto|infarto|avc|isquemic[oa] (?:em|no|na|territorio))|(?:insulto|infarto|avc|evento vascular|isquemia)\w*[^,]{0,50}(?:antig|sequelar|previ|pregress)|area\w* (?:de )?gliose|sequela de insulto vascular|alterac\w+ sequelar|sequelar|les\w+ isquemic\w* antig
    lacunar | Infartos lacunares | lacun
    microangio | Microangiopatia (doença de pequenos vasos) | microangiopat|leucoaraios|pequenos vasos|pequenas arterias|isquemia cronica|doenca (?:isquemica )?(?:microvascular|cronica)|alterac\w+ cronicas? isquemic|alterac\w+ isquemicas? cronic|\bdmv\b|(?:hipodens|hipoaten)\w*[^,]{0,60}substancia branca[^,]{0,40}(?:extens|difus|confluent)|extens\w+ (?:hipodens|hipoaten)\w*[^,]{0,30}substancia branca
    hipoxia | Lesão hipóxico-isquêmica global | hipoxic|encefalopatia anoxica|anoxia|hipoxia
    fronteira | Infarto de zona de fronteira | zona\w* (?:de |limitrofe\w* )?(?:fronteira|limitrofe)|watershed
    hiperperf | Hiperperfusão e extravasamento pós-trombectomia | hiperperfusao|extravasamento[^,]{0,40}(?:contraste|trombectomia)|pos trombectomia
  cr-hem | Hemorragia não traumática
    hip | Hematoma intraparenquimatoso | (?:hemorragi|hematoma)\w*[^,]{0,25}(?:intraparenquim|parenquimat|intracerebr|lobar|nucleocapsular|talamic|pontin|cerebelar)|(?:intraparenquim|parenquimat)\w*[^,]{0,20}(?:hemorrag|hematoma)|foco\w* (?:hemorrag|hiperdens)\w*
    hsa | Hemorragia subaracnóidea | (?:hemorrag|sangu|hemat|hiperdens|hiperaten|siderose)\w*[^,]{0,60}(?:subaracn|sulcos|cisternas)|\bhsa\b|siderose superficial
    hemoventr | Hemorragia intraventricular | hemoventric|hemorragia (?:intra ?)?ventricular|inundacao ventricular|sangue[^,]{0,30}ventricul|hemorragic[^,]{0,40}ventriculos|(?:hemat|sangu)\w*[^,]{0,40}ventricul
    microhem | Micro-hemorragias e depósitos de hemossiderina | micro ?hemorrag|micro ?sangrament|angiopatia amiloide|hemossiderin|foco\w*[^,]{0,30}hipossinal[^,]{0,30}swi
  cr-vas | Vasos
    aneurisma | Aneurisma intracraniano | aneurism|infundibul\w*[^,]{0,30}(?:comunicante|arteria|carotida)|dilatacao sacular|imagem sacular
    aterom-ic | Ateromatose e calcificações das artérias intracranianas (sifões, vertebrais) | (?:aterom\w*|ateroscler\w*|placas?|calcificac\w+)[^,]{0,60}(?:sifao|sifoes|intracranian|vertebrobasilar|carotidas? interna\w*[^,]{0,20}(?:cavernos|intracav)|vertebrais|arteria cerebral|cerebral media)|(?:sifao|sifoes)[^,]{0,30}(?:aterom|placa|calcific)
    estenose-ic | Estenose intracraniana | estenos\w*[^,]{0,50}(?:cerebra|basilar|intracranian|segmento [ampv]\d|sifao)
    oclusao-ic | Oclusão e redução de fluxo arterial intracraniano | (?:oclus|amputac|falha de enchimento|ausencia de opacific|trombo)\w*[^,]{0,50}(?:cerebral (?:media|anterior|posterior)|basilar|segmento [amp]\d|\bacm\b|\baca\b|\bacp\b)|recanalizac\w+[^,]{0,40}(?:cerebral|basilar)|hipofluxo[^,]{0,40}(?:cerebral|carotid|sifao|basilar|vertebr)|(?:reducao|ausencia)[^,]{0,20}(?:sinal de fluxo|flow void)\w*[^,]{0,40}(?:arteria|sifao|carotid)|oclus\w*[^,]{0,50}arterias cerebra
    dolico | Dolicoectasia | dolicoecta|dolicomega
    mav | MAV | malformac\w+ arterio ?venos|\bmavs?\b|\bnidus\b|extravasamento[^,]{0,10}nidus
    fistula-dural | Fístula arteriovenosa dural e carotidocavernosa | fistula[^,]{0,20}(?:arterio ?venosa|dural|carotido)
    cavernoma | Cavernoma | cavernom|(?:hem)?angioma\w* cavernos\w*(?![^,]{0,40}(?:orbit|conal|hepat))|malformac\w+ cavernos
    adv | Anomalia do desenvolvimento venoso | anomalia do desenvolvimento venoso|angioma\w* venos|\b(?:adv|dva)\b|anomalias? (?:d[oe] )?(?:desenvolvimento|drenagem) venos|anomalias do desenvolv
    tvc | Trombose venosa cerebral | tromb\w*[^,]{0,50}(?:venos|seio|sagital|transvers|sigmoid|jugular intracran)|(?:seio\w*)[^,]{0,40}(?:falha\w* de enchimento|tromb)
    vasculite-ic | Vasculite, vasoespasmo e moyamoya | vasculit\w*|vaso ?espasm|moya ?moya|vasoconstric
    var-arterial | Variantes e hipoplasias arteriais | (?:hipoplas|fenestrac|fetal|agenes|aplas|variac|dominan|duplicac)\w*[^,]{0,50}(?:arteria|vertebra(?:l|is)\b|comunicante|basilar|segmento [apv]\d|carotida|willis)|(?:arteria|vertebral|comunicante)[^,]{0,40}(?:hipoplas|fenestr|origem fetal|padrao fetal)|(?:origem|padrao|configuracao) fetal|trigeminal persistente|megabulbo|tronco unico[^,]{0,20}arteria|azigos|assimetri\w*[^,]{0,20}arterias vertebra|variante anatomica[^,]{0,30}(?:arteri|willis)
    var-venosa | Variantes dos seios venosos | (?:hipoplas|assimetri|dominan|aplas)\w*[^,]{0,40}(?:seio\w* (?:transvers|sigmoid|venos)|bulbo jugular)|seio\w* (?:transvers|sigmoid|venos)\w*[^,]{0,40}(?:hipoplas|dominan|assimetr)
  cr-tra | Trauma
    hsd | Hematoma subdural | subdura\w*|\bhsd\b
    hed | Hematoma epidural | (?:hematoma|colecao|hemorragia)\w*[^,]{0,20}(?:epidura|extradura)|\bhed\b|hematoma extra ?axia
    higroma | Higroma e coleções extra-axiais | higroma|colec\w+[^,]{0,20}(?:extra ?axia|extracerebra|liquoric)
    contusao | Contusões e lesão cortocontusa | contus\w*[^,]{0,30}(?:hemorrag|cerebra|parenquim|front|tempor|encefal|cortica)|cortocontus|corto contus|hemorragi\w+ contus
    lad | Lesão axonal difusa | axonal|focos? (?:hemat|hemorrag)\w*[^,]{0,50}(?:justacortic|corpo caloso|subcortic)
    fx-calota | Fraturas da calota e da base | fratur\w*[^,]{0,60}(?:calota|crani|occipita|parieta|fronta(?:l|is)|base do|esfenoid|clivus|afundamento)|diastase[^,]{0,20}sutura|afundamento[^,]{0,20}(?:osse|calota|crani)
    subgaleal | Hematoma subgaleal e partes moles | subgalea|cefalo ?hematoma|(?:hematoma|edema|aumento|tumefac|lacerac|espessamento|ferimento)\w*[^,]{0,40}(?:partes moles|couro cabeludo|epicran|extracrani|subcutan)
    pneumoence | Pneumoencéfalo | pneumo ?(?:encefal|crani|ventricul)
  cr-efe | Efeito de massa e hipertensão intracraniana
    herniacao | Herniações | herniac\w*[^,]{0,40}(?:subfalc|uncal|transtentor|tonsil|amigdal|cerebr|encefal|transcalv)|herniac\w+ interna
    desvio | Desvio da linha média e efeito de massa | desvio[^,]{0,40}(?:linha media|linha mediana)|efeito (?:de massa|expansivo|compressivo)
    edema-cer | Edema cerebral | (?:edema|inchaco|swelling)\w* (?:cerebral|encefalic|difuso|vasogenic)|apagamento[^,]{0,20}(?:sulcos|cisternas)
    hic | Hipertensão intracraniana idiopática | hipertensao intracranian|pseudotumor cerebr
    hipotensao | Hipotensão liquórica | hipotensao (?:liquoric|intracran)
    me | Morte encefálica | morte encefalica|ausencia de fluxo intracran
  cr-tum | Tumores e lesões expansivas
    glioma | Gliomas | gliom|glioblastom|astrocitom|oligodendrogli|gliomatos
    mening | Meningioma | meningiom
    meta-cer | Metástases encefálicas | (?:metast|secundari|implante)\w*[^,]{0,60}(?:cerebr|encefal|cerebel|intracran|intra axia|parenquim|leptomening)|(?:lesoes|lesao|nodulos)[^,]{0,60}(?:intra ?axia|encefal|cerebr|cerebel)[^,]{0,80}(?:metast|secundari)|metastases? encefal|carcinomatose
    schwannoma | Schwannomas (vestibular, trigeminal, facial) | (?:schwannom|neurinom)\w*(?![^,]{0,30}cervic)
    linfoma-snc | Linfoma do SNC | linfom\w*[^,]{0,40}(?:snc|sistema nervoso|cerebr|encefal|primari)
    ventric-tum | Tumores ventriculares e da pineal | (?:tumor|neoplas|massa|lesao expansiva|formacao expansiva)\w*[^,]{0,50}(?:pineal|aqueduto|intraventricul)|ependimom|neurocitom|papiloma[^,]{0,15}coroid|pinealom|pineocitom|germinom
    fossa-tum | Tumores da fossa posterior | meduloblastom|hemangioblastom|pilocitic
    epidermoide-ic | Epidermoide, dermoide e lipoma intracraniano | (?:cisto )?epidermoid\w*(?![^,]{0,20}(?:cutan|subcut|couro|partes))|dermoide|lipoma[^,]{0,40}(?:corpo caloso|inter ?hemisf|intracran|quadrig|pericalos|foice)
    neo-ind | Lesão expansiva sem diagnóstico definido | ~(?:lesao|formacao|processo|massa)[^,]{0,25}(?:expansiv|neoplas|tumora|infiltrativ)|neoplasi|tumor
  cr-sel | Sela
    microadenoma | Microadenoma hipofisário | microadenom
    macroadenoma | Macroadenoma hipofisário e apoplexia | macroadenom|adenoma[^,]{0,10}(?:hipofis|pituitar)|apoplexia|hemorragia[^,]{0,20}hipofis|\bpitnet
    lesao-sel | Lesão selar ou suprasselar sem diagnóstico definido | ~(?:aumento|lesao|formac\w+|massa|processo)\w*[^,]{0,60}(?:glandula hipofis|hipofis|supra ?selar|selar|sela turc)|(?:lesao|formac\w+|massa) expansiv[^.]{0,180}(?:hipofis|selar|sela turc)|lesao[^,]{0,20}(?:adeno ?hipofis|hipofis)
    sela-vazia | Sela vazia | sela[^,]{0,15}(?:parcialmente )?vazia|aracnoidocele|herniac\w+[^,]{0,30}(?:sela|selar)
    rathke | Cisto da bolsa de Rathke e craniofaringioma | rathke|craniofaringiom
    sela-out | Contorno da hipófise, haste e outras variações selares | haste (?:hipofis|pituit)|hipofisite|hipofise[^,]{0,40}(?:aument|reduz|heterogen)|alargamento[^,]{0,15}sela|(?:bordo|borda|margem|contorno) superior[^,]{0,40}(?:pituit|hipofis)
  cr-inf | Infecção e inflamação
    toxo | Neurotoxoplasmose | toxoplasm|neurotoxo
    abscesso-cer | Abscesso cerebral e empiema | (?:abscess\w*)[^,]{0,40}(?:cerebr|encefal|cerebel|front|tempor|pariet)|empiema|cerebrite
    neurocist | Neurocisticercose | (?:neuro ?)?cisticerc|escolex
    encefalite | Encefalites | encefalit|rombencefalit|herpetic|\blemp\b|leucoencefalopatia multifocal
    meningite | Meningite e ventriculite | meningit|paquimeningit|ventriculit
    realce-mening | Realce ou espessamento meníngeo/dural (descritivo) | (?:realce|espessamento)[^,]{0,30}(?:mening(?!iom)|paquimen|leptomen|dura mater|dural difus)|espessamento da dura
    neurotb | Tuberculose e fungos | tubercul(?!o\b)|criptococ|fungic\w*[^,]{0,20}(?:cerebr|encef)
  cr-des | Substância branca: focos, desmielinização e leucodistrofias
    focos-sb | Focos e áreas inespecíficas de sinal da substância branca (Fazekas) | (?:hipersinal|hiperintens|hipodens|hipoaten)\w*[^,]{0,60}substancia branca|substancia branca[^,]{0,60}(?:hipersinal|hiperintens|hipodens|hipoaten)|imagens? (?:focais? )?(?:semelhantes )?hiperintens\w*[^,]{0,80}(?:t2|flair)|fazekas|(?:areas|focos|imagens)\w* (?:focais |confluentes )?(?:de )?(?:hipersinal|alteracao de sinal|hiperintens)\w*[^,]{0,60}(?:supratentorial|subcortical|periventricular|justacortical|branca)|gliose[^,]{0,30}substancia branca|alterac\w+ de sinal[^,]{0,60}substancia branca
    em | Doença desmielinizante (esclerose múltipla e diferenciais) | esclerose multipla|desmieliniz|dawson|neuromielite|\badem\b|neurite optica|demieliniz|produtos de degradacao da membrana de mielina
    leucodist | Leucodistrofias | leucodistrof|leucoencefalopatia(?! multifocal)
  cr-tox | Tóxico-metabólicas
    pres | PRES | \bpres\b|encefalopatia posterior
    osmotica | Desmielinização osmótica e Wernicke | osmotic|mielinolis|wernicke
    metab | Outras encefalopatias metabólicas | hepatocerebr|encefalopatia (?:hepatic|metabolic|uremic|hiperamon|toxic)|hipoglicem|wilson|monoxido
  cr-deg | Degeneração, envelhecimento e demências
    atrofia | Redução volumétrica encefálica | (?:reduc\w+ (?:volumetric|do volume|de volume)|atrofi|hipotrofi)\w*(?![^,]{0,40}(?:hipocamp|mesia|mesotempor|entorrin|parotid|tireoid|submandib|muscul|prega|globo ocul))[^,]{0,60}(?:encefal|cerebr|cerebel|cortic|parenquim|difus|gener|front|pariet|volumetr)|reduc\w+ volumetric\w*(?![^,]{0,40}(?:hipocamp|mesia|parotid|tireoid))|involutiv
    sulcos-prom | Proeminência dos sulcos e do espaço subaracnóideo (inespecífica) | (?:proeminenc|alargament|acentuac|ampliac)\w*[^,]{0,40}(?:sulco|espaco\w* subarac|fissuras? (?:sylv|silv|intracran)|cissura|cisterna|folias)|(?:sulcos|espaco\w* subarac\w*|fissuras? (?:sylv|silv)\w*)[^,]{0,70}proeminen|maior amplitude da fissura
    hipocampo | Hipocampos: redução volumétrica, assimetria e hipersinal (MTA, ERICA) | (?:atrofi|reduc|assimetri)\w*[^,]{0,40}(?:hipocamp|entorrin|mesia\w* tempor|tempora\w* mesia|mesotempor)|hipocamp\w*[^,]{0,40}(?:atrofi|reduc|assimetri|hipersinal)|fissura hipocampal|\bmta\b|scheltens|hipersinal[^,]{0,30}hipocamp
    dem-out | Padrões de demência e parkinsonismo (DA, DFT, DCL) | alzheimer|fronto ?tempora\w*[^,]{0,20}demenc|demenc|parkinson|atrofia (?:de )?multiplos sistemas|paralisia supranuclear|huntington|esclerose lateral|\b(?:dcl|dft)\b|corpos de le[vw]y
    hpn | Padrão DESH e suspeita de hidrocefalia de pressão normal | pressao normal|\bhpn\b|\bdesh\b|angulo caloso|angulo calos|desproporcion\w*[^,]{0,30}sulcos|bolsao liquorico
    waller | Degeneração walleriana | walleriana
    olivar | Degeneração olivar hipertrófica | degenera\w*[^,]{0,20}oliva|oliva\w*[^,]{0,20}hipertrof|guillain|mollaret
    diasquise | Degeneração pontocerebelar e diásquise cerebelar | diasquis|hipoperfus\w*[^,]{0,40}cerebel|degenera\w*[^,]{0,20}ponto ?cerebel
    mineral | Depósitos minerais (ferro), nigrossomo-1 e sistema dopaminérgico | deposic\w+ de minera|nigross?omo|dopaminerg|substancia in[on]+i[mn]+ada
  cr-fun | Perfusão e espectroscopia
    hipoperf | Hipoperfusão regional e assimetria de perfusão (ASL, DSC) | hipoperfus|perfusao[^,]{0,60}(?:menos acentuad|reduzid|assimetr|diminu)|assimetria\w*[^,]{0,30}perfusao
    espectro | Alterações no espectro de RM (colina, NAA, mioinositol, lactato) | espectroscop\w*[^,]{0,90}(?:eleva|reduc|aument|pico|lactato|alterad)|(?:eleva|reduc|aument)\w* d[oa]s? (?:niveis d[oe] |relacao )?(?:colina|mioinositol|naa|n acetil|lactato)|relacao (?:naa|mioinositol)
  cr-liq | Ventrículos e liquor
    hidro | Hidrocefalia | hidrocefal|transudac\w+ (?:liquor|epend)|transependim
    ventric-dil | Dilatação do sistema ventricular (descritiva, sem hidrocefalia definida) | (?:proeminen|dilata|alargament|ectasia|aument|ampliac)\w*[^,]{0,30}(?:sistema ventricular|ventriculos?|iv ventric)|(?:sistema ventricular|ventriculos?)[^,]{0,30}(?:dilatad|aument|proeminen|amplo)
    assim-ventr | Assimetria ventricular | assimetri\w*[^,]{0,30}ventric|ventric\w*[^,]{0,30}assimetri
    aracnoide | Cisto aracnoide | cistos? (?:de )?aracn|cisto\w* (?:da )?aracnoi
    coroide | Cisto coloide, do plexo coroide e neuroglial | cisto\w* coloide[^,]{0,30}ventric|xantogranulom|cisto\w*[^,]{0,20}(?:plexo|coroid|neuroglia|neuroepite|ependim)|cisto\w* (?:da )?pineal|pineal[^,]{0,20}cist
  cr-epi | Epilepsia e malformações
    emt | Esclerose mesial temporal | esclerose (?:mesial|hipocamp|temporal)
    ictal | Alterações pós-ictais | ictal|ictais|periictal
    cortical | Malformações do desenvolvimento cortical | displasia cortical|polimicrogir|esquizencefal|heterotop|lisencefal|paquigir|perisylvian|hemimegalencef
    facomatoses | Facomatoses e síndromes neurocutâneas | facomatos|esclerose tuberosa|sturge|neurofibromatos|\bnf ?[12]\b|von hippel|lindau
    chiari | Chiari e ectopia tonsilar | chiari|(?:ectopia|insinuac|descenso|desciment|migrac)\w*[^,]{0,30}(?:tonsil|amigdalas? cerebel)|tonsil\w* cerebel\w*[^,]{0,40}(?:baix|insinua|abaixo)
    caloso | Corpo caloso e linha média | (?:agenes|disgenes|hipogenes|hipoplas|afilament)\w*[^,]{0,25}(?:corpo caloso|septo)|dandy|holoprosencef|encefalocel|meningocel
  cr-cal | Calota e couro cabeludo
    osteoma-cal | Osteoma, hemangioma e ilhotas ósseas da calota | osteoma(?![^,]{0,40}(?:seio|etmoid|frontal|maxil|esfenoid|paranasal|conduto))|hemangioma\w*[^,]{0,40}(?:calota|diploe|diploic|abobada|osse)|(?:ilhota|foco)\w*[^,]{0,40}(?:esclerotic|ossea|compacta)\w*
    calota-les | Lesão da calota sem diagnóstico definido | ~(?:lesao|lesoes|formac\w+|nodulo)\w*[^,]{0,40}(?:calota|diploe|diploic|abobada|osso frontal|osso parietal|osso occipital)
    hiperostose | Hiperostose frontal e espessamento da calota | hiperostos|espessamento[^,]{0,25}(?:calota|diploe|tabua)
    calota-sist | Paget, displasia fibrosa e doença metabólica | paget|displasia fibrosa|osteodistrof|trabeculad
    calota-meta | Lesões líticas e metástases da calota | (?:litic|blastic|metast|secundari)\w*[^,]{0,40}(?:calota|crani\w*|osse)|mieloma[^,]{0,40}(?:calota|crani)|(?:calota|crani)\w*[^,]{0,40}mieloma
    cisto-cut | Cisto epidérmico e lipoma do couro cabeludo | (?:epidermic|sebace|triquilem|inclusao)\w*|lipoma[^,]{0,40}(?:subgalea|couro|front|occipit|epicran|partes moles)
  cr-pos | Pós-operatório e dispositivos
    craniotomia | Craniotomia, craniectomia e cranioplastia | craniotom|craniectom|cranioplast|trepanac|(?:manipulac|abordagem|pos ?operat|pos ?cirurg)\w*(?![^,]{0,60}(?:nasossinus|paranas|mastoid|tireoid|cervic|seio|orbit|maxil|mandib))[^,]{0,60}(?:crani|calota|encefal|front|pariet|tempor|occipit|suboccip|transesfen)|soluc\w+ de continuidade[^,]{0,40}calota
    dvp | Derivação ventricular | derivac\w+ (?:ventric|externa|liquor)|\b(?:dve|dvp)\b|cateter\w*[^,]{0,40}ventric|valvula[^,]{0,20}ventric|canula\w*[^,]{0,20}(?:derivac|ventric)
    emboliz | Clipe, coil, stent e embolização | \bclip\w*[^,]{0,30}(?:aneurism|metalic|cirurg)|\bcoils?\b|molas?\b[^,]{0,20}(?:emboli|metal)|emboliza|stent[^,]{0,40}(?:intracran|cerebral|sifao)
    cavidade | Cavidade cirúrgica e leito de ressecção | cavidade (?:cirurgic|de resseccao)|resseccao[^,]{0,40}(?:tumor|lesao|cerebr|front|tempor)|leito cirurgic\w*[^,]{0,40}(?:cerebr|encef|front|tempor|pariet)
    radionec | Radionecrose e alterações encefálicas pós-radioterapia | radionecros|(?:pos|apos) ?radioterap\w*[^,]{0,40}(?:encefal|cerebr)|leucoencefalopatia (?:pos|por) radio
  cr-inc | Achados incidentais, residuais e fisiológicos
    calc-base | Calcificações fisiológicas ou incidentais (núcleos da base, foice, pineal, plexo coroide) | calcific\w*[^,]{0,50}(?:nucleos? da base|palid|globo|lenticul|pineal|plexo\w* coroid|fisiologic|foice|dentead)|doenca de fahr
    calc-resid | Calcificações residuais e granulomas calcificados | (?:granulom\w*|foco\w*|nodulo\w*|lesao|lesoes|calcificac\w+)[^,]{0,30}(?:calcific|residua|sequela)\w*(?![^,]{0,60}(?:tonsil|amigdal|tireoid|linfonod|parotid|carotid|placa|meningiom|foice|pineal|coroid|palid|nucleos? da base|ganglios? (?:da base|basa)))|calcificac\w+[^,]{0,40}(?:puntiform|parenquim|intraparenq|inespecific|distrofic)(?![^,]{0,60}(?:tonsil|amigdal|tireoid|parotid))
    virchow | Espaços perivasculares | perivascular|virchow|etat crible
    granul-arac | Granulações aracnoides | granulac\w+ (?:aracn|pacchion)|pacchion
    cavum | Cavum do septo pelúcido e vergae | \bcavum\b(?! nas| da nas)|vergae|septo pelucido
    megacist | Megacisterna magna | mega ?cisterna|cisterna magna
    cisto-pineal | Cisto da pineal | (?:cisto\w*|formac\w+ cistic\w*)[^,]{0,60}pineal|pineal[^,]{0,20}cisti?
cp | Cabeça e Pescoço
  cp-sei | Seios da face e nariz
    sinus-aguda | Sinusopatia com atividade inflamatória (aguda ou agudizada) | sinus\w*[^,]{0,30}agud|nivel\w* (?:hidro ?aere|liquid)\w*|conteudo[^,]{0,20}(?:aerado|bolhoso|espumoso)|(?:aspecto|conteudo|secrec\w+)[^,]{0,15}bolhos|inflamator\w* em atividade|atividade inflamator
    sinus-cronica | Sinusopatia crônica | sinus\w*[^,]{0,60}cronic|cronic\w*[^,]{0,30}sinus|(?:osteite|esclerose|espessamento osseo)[^,]{0,40}(?:paredes?|seio)
    sinus | Espessamento mucoso e sinusopatia inespecífica | ~sinusopat|sinusit|(?:espessament|velament|opacific|preenchiment|obliterac|material|secrec)\w*(?:(?! e )[^,]){0,70}(?:seio\w*|maxilar\w*|etmoid\w*|esfenoid\w*|paranasa\w*|celulas etmoid|frontais)|doenca (?:inflamatoria )?sinus|pansinusopat
    retencao | Cisto de retenção mucoso e pólipo | cisto\w*[^,]{0,20}(?:retenc|mucos)|polip\w*|polipos|antrocoan
    polipose | Polipose nasossinusal | polipose
    fungica | Sinusite fúngica e invasiva | (?:fungic|fungo|micetom|aspergil|mucormic)\w*|sinusopatia[^,]{0,20}invasiv|bola fungica
    mucocele | Mucocele | mucocel|piocel
    septo | Septo nasal: desvio, sinuosidade e esporão | desvio[^,]{0,30}(?:septo|septal)|septo nasal|esporao|sinuosidade[^,]{0,20}septo
    ostiomeatal | Complexo ostiomeatal e padrões de drenagem | ostiomeat|infundibulo\w*[^,]{0,20}(?:maxil|etmoid|obstru|obliter|oblit)|recesso\w* (?:fronta|esfenoetmo)
    silencioso | Hipoplasia do seio maxilar e seio silencioso | seio silencioso|(?:hipoplas|atelectas)\w*[^,]{0,20}(?:seio\w* maxil|maxil)|reduc\w+ das dimensoes do seio maxil
    osteoma-sei | Osteoma e lesões fibro-ósseas dos seios | osteoma[^,]{0,40}(?:seio|etmoid|fronta|maxil|esfenoid|paranasa)|fibroma ossificante|fibro ?osse|lesao ossea[^,]{0,50}(?:seio|maxil|etmoid|fronta)
    tum-sei | Tumores e lesões expansivas nasossinusais | nasoangiofibrom|angiofibrom|papiloma invertid|estesioneuro|(?:carcinom|neoplas|tumor|lesao expansiva|formacao expansiva|melanom)\w*[^,]{0,40}(?:nasa|seio|maxil|etmoid|nasossinus|paranas)
    odontog-sinus | Sinusopatia odontogênica e fístula oroantral | odontogenic\w*[^,]{0,30}(?:sinus|maxil)|(?:sinus\w*)[^,]{0,40}odontogenic|oro ?antral|buco ?sinus
    pos-sei | Pós-operatório nasossinusal | (?:antrostom|etmoidectom|turbinectom|septoplast|uncinectom|maxilectom|antrectom|\bfess\b)\w*|(?:manipulac|pos ?operat|pos ?cirurg|abordagem)\w*[^,]{0,50}(?:nasossinus|paranas|seio|maxilar|nasal)|pos ?operator\w*[^.]{0,60}cornet
    conchas | Conchas nasais: bolhosa, paradoxal e hipertrofia mucosa | (?:concha|cornet)\w*[^,]{0,30}(?:bolhos|pneumatiz|paradox)|pneumatizac\w*[^,]{0,20}(?:concha|cornet)|paradox\w*[^,]{0,25}(?:cornet|concha)|(?:hipertrof|espessament)\w*[^,]{0,40}(?:cornet|concha)
    var-sei | Variantes dos seios e de risco cirúrgico (Keros, Onodi, Delano, canais protrusos, hipoplasia) | keros|onodi|fossas? olfator\w* assimetric|projec\w+ d[oe]s? cana(?:l|is) d?[oe]?s?|ostios? acessorio|(?:hipoplas|assimetri)\w* dos? seios? (?:fronta|esfenoid)|hipoplas\w* dos? seios? fronta|assimetria dos seios esfenoid|tipo (?:iii|iv) de de ?lano
  cp-tem | Osso temporal e ouvido
    ome | Otite média e otomastoidopatia aguda | (?:otite media|otomastoid|mastoid)\w*[^,]{0,30}(?:agud|efusiv|coalesc)|mastoidite aguda
    mastoido | Otomastoidopatia inespecífica | ~(?:oto)?mastoidopat|otomastoid|mastoidit|otite media|(?:velament|opacific|preenchiment|obliterac|material|secrec|conteudo)\w*[^,]{0,60}(?:mastoid|timpanic|antro|ouvido medio|orelha media|cavidade\w* timp)
    omc | Otite média crônica e timpanoesclerose | (?:otite|otomastoid|mastoid)\w*[^,]{0,30}cronic|timpanoescl|(?:hipopneumat|esclerose|esclerotic|ebane)\w*[^,]{0,30}mastoid|mastoid\w*[^,]{0,30}(?:hipopneumat|esclero|reduzida pneumat)
    colesteatoma | Colesteatoma | colesteatom|esporao de chausse
    erosao-tem | Erosão ossicular ou do scutum/tegmen (descritiva) | (?:erosao|amputac|desgaste)\w*[^,]{0,40}(?:esporao|scutum|ossicul|cadeia|tegmen|bigorna|martelo)
    compl-mast | Complicações das otomastoidites | (?:abscess|empiema|erosao ossea|bezold|petrosite|apicite|tromboflebit)\w*[^,]{0,50}(?:mastoid|petros|retroauric|temporal)|(?:afilament|soluc|erosa)\w*[^,]{0,60}(?:tegmen|mastoid)
    cae | Conduto auditivo externo (cerúmen, otite externa, exostose, irregularidades) | conduto\w* auditiv\w* extern|meato acustico externo|\bcae\b|otite externa|cerum|exostos|atresia[^,]{0,20}(?:conduto|aural|meato)|osteoma[^,]{0,20}conduto
    mt | Membrana timpânica e timpanoplastia | membrana\w* timpanic|timpanoplast|tubo\w* de ventilac|miringot
    mastoidectomia | Mastoidectomia e próteses ossiculares | mastoidectom|cavidade (?:aberta|radical)|estapedectom|protese\w*[^,]{0,20}(?:ossicul|estap)|ossiculoplast
    otosclerose | Otosclerose | oto(?:e)?scleros|otoespongi|fissula
    labirinto | Labirinto, canais semicirculares e cóclea | labirint|(?:deiscenc|displas|malform|hipoplas)\w*[^,]{0,40}(?:canal semicircular|coclea|vestibul|aqueduto|semicircular)|aqueduto vestibular|mondini|implante coclear|coclea
    fx-temporal | Fratura do temporal e hemotímpano | fratur\w*[^,]{0,50}(?:mastoid|petros|temporal|otic)|hemotimpan
    apice-petroso | Ápice petroso | (?:apice|apices) petros|granuloma de colesterol
    jugular-tem | Variantes vasculares do temporal (bulbo jugular alto, carótida aberrante) | (?:bulbo\w* jugular|jugular)[^,]{0,30}(?:alto|deiscen|procident|proeminen|alta)|carotida[^,]{0,15}aberrant
    glomus-tem | Paraganglioma timpânico e jugular (glomus) | glomus (?:timp|jugul)|paraganglioma[^,]{0,20}(?:timp|jugul)|glomus
    facial | Nervo facial | nervos? facia(?:l|is)|paralisia facial|bell\b
  cp-orb | Órbita
    celulite-orb | Celulite pré e pós-septal | (?:pre|pos|retro) ?septa|celulite[^,]{0,20}(?:orbit|periorbit|palpebr)|abscesso[^,]{0,20}(?:orbit|subperios)
    fx-orb | Fraturas da órbita | (?:fratur\w*)[^,]{0,50}(?:orbit|assoalho|lamina papir)|blow ?out
    graves | Orbitopatia tireoidiana (Graves) | graves|orbitopat
    musc-orb | Músculos extraoculares e proptose (descritivo) | proptos|exoftalm|muscul\w+ (?:extrinsec|extraocul|reto\w* (?:media|infer|later|super))
    globo | Globo ocular | bulbi|globo\w* ocular\w*[^,]{0,50}(?:reduz|atrof|calcific|alongad|deform|rot|ruptur|aument)|descolamento[^,]{0,20}(?:retin|coroid)|hemorragia vitrea|estafilom|facectom|afac|cristalin|lente intraocular|protese ocular|drus|buftalm|miopia|eviscerac|enucleac
    tum-globo | Tumores intraoculares (melanoma, retinoblastoma) | melanoma[^,]{0,15}(?:coroid|uve|ocul)|retinoblast
    nervo-opt | Nervo óptico e papila | (?:nervo\w*|bainha\w*) (?:d[oe]\w* nervo\w* )?optic|papila|papiledem|tortuosidade[^,]{0,20}optic
    massa-orb | Lesões e massas da órbita | (?:hemangiom|lesao|formac|tumor|massa|linfom|pseudotumor|venos)\w*[^,]{0,40}(?:orbit|intraconal|extraconal|retrobulb|olho)
    lacrimal | Glândula e via lacrimal | lacrima|dacrio
  cp-far | Faringe e laringe
    adenoide | Adenoides e tonsilas | adenoid[ei]\w*(?! cistic)|(?:hipertrof|aument|hiperplas|proeminen)\w*[^,]{0,40}(?:tonsil|amigdal|anel de waldeyer|linfoide)|(?:tonsil|amigdal)\w* (?:palatin|faring|lingua)\w*[^,]{0,30}(?:aument|proemin|hipertr)|hipertrofia do cavum|tonsilolit|calcificac\w+[^,]{0,20}(?:tonsil|amigdal)
    amigdalite | Amigdalite e abscesso periamigdaliano | amigdalit|tonsilit|peri ?(?:amigdal|tonsil)|parafaring\w+ abscess
    nasofar | Nasofaringe: espessamento, assimetria e cisto de Tornwaldt | tornwaldt|(?:nasofaring|rinofaring|rosenmuller|cavum)\w*[^,]{0,40}(?:espess|assimetr|aument|cisto)|(?:espess|assimetr|cisto)\w*[^,]{0,40}(?:nasofaring|rinofaring|rosenmuller)
    ca-nasofar | Tumor ou lesão expansiva da nasofaringe | (?:lesao|neoplas|tumor|carcin|massa|formacao)\w*[^,]{0,40}(?:nasofaring|rinofaring|rosenmuller)|(?:nasofaring|rinofaring)\w*[^,]{0,40}(?:lesao|neoplas|tumor|carcin|massa)
    orofar | Lesões da orofaringe e da base da língua | (?:lesao|espess|neoplas|tumor|carcin|formac|infiltrat)\w*[^,]{0,50}(?:orofaring|base da lingua|valecul|palato mole|tonsila palat|amigdala)
    hipofar | Hipofaringe e seio piriforme | hipofaring|pirifor|retrocricoid
    laringe | Laringe: lesões, pregas e cartilagens | (?:lesao|espessament|neoplas|tumor|carcin|formac|infiltr|assimetri|esclerose|edema|cisto|massa|vegeta)\w*[^,]{0,50}(?:laring|glot|supraglot|epiglot|ariepiglot|banda ventric|cartilagem (?:tireoid|cricoid|ariten)|prega\w* voca)|epiglotite|laringite
    prega-vocal | Assimetria e alteração da mobilidade da prega vocal | (?:paralis|medializ|paramedian|atrofi)\w*[^,]{0,30}(?:prega|corda)\w* voca|(?:prega|corda)\w* voca\w*[^,]{0,40}(?:paralis|medianiz|medializ|paramedian)|(?:assimetri|retificac|mobilidade)\w* da?s? ?pregas? voca
    laringocele | Laringocele | laringocel
    zenker | Divertículo de Zenker e esôfago cervical | zenker|diverticul\w*[^,]{0,30}(?:faring|esofag)|esofago cervical
    traqueo | Via aérea, traqueostomia e estenose | traqueost|estenose[^,]{0,20}(?:traque|subglot)|(?:reduc|estreit|desvio)\w*[^,]{0,30}(?:coluna aerea|via aerea|traque)
  cp-esp | Espaços cervicais
    abscesso-cerv | Abscesso e celulite cervical | abscess\w*[^,]{0,50}(?:cervic|submandib|parafaring|retrofaring|mastigat|subling|prevertebr|odontog)|(?:celulite|flegmao|fasciit|ludwig|infecc)\w*[^,]{0,40}(?:cervic|submandib|face|pescoco|odontog)|colec\w*[^,]{0,40}(?:cervic|retrofaring|parafaring|submandib)|mediastinite|abscess
    parafar | Espaço parafaríngeo | parafaring
    mastig | Espaço mastigatório | mastigad|mastigat|masseter|pterigoid\w*[^,]{0,30}(?:lesao|infiltr|aument)
    carotideo | Espaço carotídeo: paragangliomas, schwannomas e outras lesões | paragangliom|glomus|quimiodectom|corpo carotid|espaco carotid|schwannom\w*[^,]{0,30}cervic|neurofibrom
    retrofar | Espaço retrofaríngeo e prevertebral | retrofaring|pre ?vertebra|longus colli|tendinite calcarea
    lipoma-cerv | Lipoma e partes moles do pescoço | lipom\w*[^,]{0,40}(?:cervic|pescoco|nucal|supraclav|subcut|muscul)|lipom|densidade de gordura[^,]{0,10}
    atrofia-pm | Atrofia de partes moles superficiais | (?:altera\w+ )?(?:atrof|reduc)\w* d[aeo]s? (?:planos de )?partes moles
  cp-lin | Linfonodos
    ln-reac | Linfonodos proeminentes, habituais ou reacionais | linfonod\w*[^,]{0,50}(?:proeminen|reaciona|numero|habitua|nao aument|inespecif|limite)|linfadenit|linfonodo\w*[^,]{0,40}(?:hilo|cortical)
    ln-necro | Linfonodos com necrose ou área hipodensa central | (?:linfonod|linfad|adenop)\w*[^.]{0,70}(?:necro|hipodens|hipoatenu|cistic|area central|centro (?:hipo|liquid))|necrose[^,]{0,30}(?:linfonod|ganglio)
    ln-aum | Linfonodomegalias | linfonodomega|adenomega|linfadenopat|linfonod\w*[^,]{0,30}aumentad|conglomerad\w* linfon
    ln-meta | Linfonodos suspeitos ou metastáticos | (?:linfonod|linfad|adenop)\w*[^,]{0,70}(?:metast|secundari|suspeit|extracapsul|extranodal|neoplas|atipic)|metast\w*[^,]{0,20}linfonod
    ln-linfoma | Linfoma e doença granulomatosa | linfoma|linfoprolifer|tuberculose ganglion|escroful
  cp-sal | Glândulas salivares
    sialolit | Sialolitíase e ectasia ductal | sialolit|(?:calcul|calcific|ectas|dilatac)\w*[^,]{0,40}(?:wharton|stenon|parotid|submandib|ducto salivar|ductal)|ectasia\w* ducta
    sal-het | Heterogeneidade do realce das glândulas salivares (inespecífica) | (?:glandulas? )?(?:submandib|parotid)\w*[^,]{0,40}(?:heterogen|realce heterogen)|heterogen\w*[^,]{0,40}glandulas? (?:subm|parot)
    sialoaden | Sialoadenite e parotidite | sialoaden|sialadenit|parotidit|sjogren
    nod-parot | Nódulos e lesões da parótida (pleomórfico, Warthin e outros) | (?:nodul|lesao|lesoes|formac|tumor|massa|adenom)\w*[^,]{0,50}parotid|parotid\w*[^,]{0,50}(?:nodul|lesao|tumor)|pleomorf|warthin
    nod-subm | Nódulo submandibular e sublingual | (?:nodul|lesao|formac|tumor)\w*[^,]{0,40}(?:glandula submandib|sublingua)|ranula|adenoide cistic
    sal-atrof | Lipossubstituição, atrofia e ausência de glândula | (?:lipossub|atrof|substituic|ausenc|reduc|agenes)\w*[^,]{0,40}(?:parotid|submandib|salivar)|(?:parotid|submandib)ectom
  cp-tir | Tireoide e paratireoide
    nod-tir | Nódulos tireoidianos | (?:nodul|cist|lesao|imagem|imagens)\w*[^,]{0,60}(?:tireoid|tireoide|lobo (?:direito|esquerdo) da tir|istmo)(?!eoglos)|tireoid\w*[^,]{0,60}(?:nodul|cisto)|ti ?rads|cistos? coloid\w*(?![^,]{0,30}ventric)
    bocio | Bócio e bócio mergulhante | bocio|tireoide[^,]{0,40}(?:aument|volumos)|aumento[^,]{0,25}tireoid
    tireopatia | Tireoidopatia difusa e tireoidite | tireoidit|tireo(?:ido)?patia|tireoid\w*[^,]{0,60}(?:heterogen|atrof|reduzid|hipodens|diminu)|hashimoto
    tireoidectomia | Tireoidectomia e leito cirúrgico | tireoidectom|leito tireoid|loja tireoid|tireoide nao caracteriz
    ca-tir | Câncer de tireoide | (?:carcinom|neoplas|maligna)\w*[^,]{0,30}tireoid
    paratir | Paratireoide | paratireoid|paratireoid
  cp-ora | Cavidade oral, mandíbula e ATM
    periapical | Doença periapical e periodontal | peri ?apica|periodont|carie|raiz\w* residu|odontogenic\w*(?![^,]{0,30}(?:sinus|maxil|absc))|osteite condens
    cisto-mand | Cistos dos maxilares (dentígero, radicular, nasopalatino) | (?:cisto\w*)[^,]{0,20}(?:dentiger|radicul|odontog|nasopalat|mandib|maxil)|queratocist
    tum-odont | Tumores odontogênicos (ameloblastoma, odontoma, cementoblastoma) | ameloblast|odontom|cementoma|cementoblast|cemento
    atm | ATM | \batm\b|temporo ?mandib|condilo\w* mandib|eminencia articular
    osteonec | Osteomielite e osteonecrose da mandíbula | (?:osteomiel|osteonecr|osteorradio)\w*
    lingua | Lesões da língua, assoalho da boca e cavidade oral | (?:lesao|neoplas|tumor|carcin|espess|infiltr|formac)\w*[^,]{0,40}(?:lingua\b|lingual|assoalho|boca|cavidade oral|gengiv|retromolar|jugal|palato duro|labio)|glossectom
    torus | Tórus e variantes ósseas | \btorus|exostose[^,]{0,20}(?:mand|palat)|toros
    dente | Dentes inclusos e ausências | (?:dente|molar|elemento\w* dentari)\w*[^,]{0,20}(?:incluso|impactad|ausen)|edentul
    esqueletica | Discrepância esquelética maxilomandibular | discrepanc\w* (?:esquelet|maxilo)|prognatis|retrognat|angulos? (?:sna|snb|anb)
  cp-con | Lesões congênitas
    tireoglosso | Cisto do ducto tireoglosso | tireo ?glos|tirogloss
    branquial | Cisto branquial | branquia|fenda branq
    linfatica | Malformação linfática e venosa | linfangiom|higroma cistic|malformac\w+ (?:linfatic|venosa|vascular|linfoven)|flebolit
    tir-ectop | Tireoide ectópica | tireoid\w*[^,]{0,20}(?:ectopic|lingual)|ectopi\w*[^,]{0,20}tireoid
  cp-vas | Vasos cervicais
    aterom-car | Ateromatose e placas carotídeas | (?:aterom\w*|placa\w*|ateroscler\w*|calcificac\w+)[^,]{0,60}(?:carotid|bulbo|bifurcac|cervic|arco|supra ?aortic|troncos)|carotid\w*[^,]{0,40}(?:aterom|placa)|placas? de ateroma|ateromatos
    estenose-car | Estenose carotídea e vertebral | estenos\w*(?![^,]{0,60}canal (?:vertebral|raquian))[^,]{0,60}(?:carotid|\baci\b|bulbo|vertebra(?:l|is)\b|subclav|ostio)|(?:carotid|vertebral)\w*[^,]{0,40}(?:estenos|suboclus)|nascet|(?:reduc|aumento)\w*[^,]{0,40}(?:calibre|velocidade)[^,]{0,60}(?:carotid|vertebra)|(?:carotid|vertebral)[^,]{0,60}(?:reduc|aumento)\w*[^,]{0,20}(?:calibre|velocidade)|estenotic\w*[^.]{0,60}carotid
    oclusao-car | Oclusão carotídea e vertebral | (?:oclus|ausencia de opacific|nao opacific)\w*[^,]{0,50}(?:carotid|vertebra(?:l|is)\b|\baci\b)|(?:carotid|vertebral)\w*[^,]{0,40}(?:oclu[si])|ausencia de fluxo[^,]{0,50}(?:carotid|vertebra)
    disseccao | Dissecção, pseudoaneurisma e web | dissec|pseudo ?aneurism|\bflap\b|carotid web|web carot|displasia fibromusc
    tortuos | Tortuosidade e trajeto retrofaríngeo | (?:tortuos|alongament|kink|coil|loop|acotovel|retrofaring)\w*[^,]{0,40}(?:carotid|vertebra(?:l|is)\b|vasos)|carotid\w*[^,]{0,50}(?:retrofaring|tortuos|medializ)
    var-arco | Variantes do arco aórtico e troncos | (?:arco (?:aortic|bovin))|tronco bovino|subclavia[^,]{0,20}(?:aberrant|retroesof)|origem[^,]{0,40}(?:comum|direta|arco)|lusoria
    roubo | Roubo da subclávia | roubo
    jugular | Trombose da jugular e Lemierre | tromb\w*[^,]{0,30}jugular|jugular\w*[^,]{0,30}tromb|lemierre
    stent-car | Stent e endarterectomia | stent[^,]{0,40}(?:carotid|vertebr|subclav)|endarterect|neo ?intima|\bstent\b
  cp-trf | Trauma da face
    fx-nasal | Fratura nasal e naso-órbito-etmoidal | fratur\w*[^,]{0,30}(?:nasa|nariz|septo|naso ?orb|noe\b)
    fx-zigo | Fratura zigomaticomaxilar e Le Fort | fratur\w*[^,]{0,50}(?:zigomat|maxil|malar|pteri)|le ?fort|complexo zigomat
    fx-mand | Fratura da mandíbula e luxação da ATM | fratur\w*[^,]{0,40}(?:mandib|condil|sinfis|coronoid)|luxac\w*[^,]{0,30}(?:atm|temporo|mandib|condil)
    enfis-face | Hemossinus, enfisema e partes moles da face | hemossinus|hemosinus|enfisema[^,]{0,30}(?:subcut|face|orbit|cervic)|corpo\w* estranh
  cp-bas | Base do crânio
    clivus | Lesões do clivo e da base do crânio (cordoma, condrossarcoma) | cordom|condrossarcom|(?:lesao|infiltr|erosao)\w*[^,]{0,25}(?:cliv|base do crani)
    fistula-liq | Fístula liquórica e meningocele | fistula\w* liquor|rinorr?eia|rinoliquor|otoliquor|(?:deiscenc|falha ossea|defeito osseo)\w*[^,]{0,50}(?:cribri|etmoid|tegmen|teto|esfenoid)
    perineural | Forames, nervo trigêmeo e seio cavernoso (inclui disseminação perineural) | perineura|(?:forame|fissura)\w*[^,]{0,30}(?:alarg|infiltr|oval|redondo)|trigem|cavo de meckel|seio\w* cavernos
    jcc | Transição craniocervical | platibasia|invaginac\w* basilar|impressao basilar|odontoide|atlanto|assimilac
  cp-pos | Pós-tratamento
    esvaz | Esvaziamento cervical e retalhos | esvaziamento|retalho|(?:manipulac|pos ?operat|pos ?cirurg)\w*[^,]{0,50}(?:cervic|pescoco)
    rt-cp | Alterações pós-radioterapia | radioterap|actinic|pos ?rt\b|radica
    laringectomia | Laringectomia | laringectom|faringolaring
    recidiva | Recidiva tumoral (ou suspeita) | recidiv|recorrenc
  cp-inc | Achados incidentais, residuais e fisiológicos
    calc-tons | Calcificações das tonsilas (tonsilólitos) | (?:tonsil|amigdal)\w*[^,]{0,60}calcific|calcific\w*[^,]{0,50}(?:tonsil|amigdal)|tonsilolit|(?:tonsil|amigdal)\w*[^.]{0,80}calcificac\w+ residua
    estiloide | Processo estiloide alongado e ligamento estilo-hióideo | estiloid\w*[^,]{0,40}(?:along|calcific|ossific)|(?:along|calcific|ossific)\w*[^,]{0,40}estil\w*|estilo ?hioid
    faceta-cerv | Coluna cervical incluída no estudo (facetas e discos) | interfacet|facetari|uncovertebra
co | Coluna
  co-deg | Discos e degeneração
    disc-desid | Desidratação discal, redução da altura do disco e discopatia degenerativa | desidrata\w*[^,]{0,25}disc|disc\w*[^,]{0,25}(?:desidrat|degenerad|hipossinal)|reducao\w*[^,]{0,25}(?:altura|espaco)\w*[^,]{0,10}disc|discopatia|degeneracao\w* disc|espondilodisc\w*(?:artros|patia)|espondilo ?artros|espondilartros|espondilos
    abaul | Abaulamento discal difuso | abaulament\w*[^,]{0,30}(?:disc|anel|difus|circunferenc|posterior)|(?:disc|anel)\w*[^,]{0,25}abaulament|abaulamentos? discais?
    protr | Protrusão discal (central, paracentral e subarticular) | protrus\w*[^,]{0,40}(?:disc|central|paracentral|subarticular|posterior|posterolateral|anel|disco)|disc\w*[^,]{0,25}protrus
    disc-foram | Protrusão ou hérnia foraminal e extraforaminal | (?:protrus|hernia|extrus|abaulament)\w*[^,]{0,40}(?:foramin|extraforamin)|(?:foramin|extraforamin)\w*[^,]{0,30}(?:protrus|hernia|extrus)
    hernia | Hérnia discal | hernia\w*(?: disc\w*| de disco| nuclear)|\bhnp\b|disc\w*[^,]{0,20}hernia
    disc-extr | Extrusão, migração e sequestro discal | hernia\w* (?:disc\w* )?extrus|extrus\w*[^,]{0,30}(?:disc|hernia|fragment|cranial|caudal)|disc\w*[^,]{0,30}extrus|sequestr\w*[^,]{0,30}(?:disc|fragment|hernia)|fragmento\w* (?:disc\w* )?(?:sequestr|livre|migrad)|migrac\w+[^,]{0,20}(?:cranial|caudal)
    schmorl | Hérnia intravertebral (nódulo de Schmorl) | schmorl|hernia\w* intravertebr
    anel-fiss | Fissura do anel fibroso (zona de alta intensidade) | fissur\w*[^,]{0,25}anel|anel fibroso[^,]{0,30}(?:fissur|rotur|rup)|\bhiz\b|zona de alta intensidade
    disc-gas | Vácuo e calcificação discal | fenomeno do vacuo|vacuo (?:disc|intradisc)|gas intradisc|calcificac\w+ disc|disc\w*[^,]{0,20}calcific
    osteofito | Osteofitose marginal | osteofit(?![^,]{0,20}uncovertebra)\w*|bico\w* de papagaio
    uncoartrose | Uncoartrose (hipertrofia uncovertebral) | unco ?artros|uncartros|artrose uncovertebra|(?:hipertrof|osteofit)\w*[^,]{0,20}uncovertebra
    modic | Alterações de Modic (tipos 1, 2 e 3) e das placas terminais | modic|placas? terminais?[^,]{0,40}(?:alterac|sinal|edema|hipersinal|esclerose)|(?:alterac|edema|esclerose)\w*[^,]{0,40}placas? terminais?|platos? vertebra
    opll | Ossificação ligamentar e hiperostose esquelética difusa | ossificac\w+[^,]{0,30}ligament|\bopll\b|hiperostose esqueletica|forestier|\bdish\b
    sacroiliaca-deg | Artrose sacroilíaca | (?:artros|osteoartros|osteofit|degenera|esclerose)\w*[^,]{0,30}sacroiliac|sacroiliac\w*[^,]{0,30}(?:artros|degenerat)
  co-fac | Facetas, ligamentos e processos posteriores
    artrose-fac | Artrose e hipertrofia das facetas articulares | (?:artros|artropatia|hipertrof|osteoartros|degenera|espessament|esclerose)\w*[^,]{0,30}(?:facet|interapofis|zigapofis)|facet\w*[^,]{0,25}(?:artros|hipertrof|degenerat|derrame|esclerose)
    cisto-sinov | Cisto sinovial ou gangliônico | cisto\w* (?:sinovia|ganglion)|cisto\w*[^,]{0,30}(?:facet|interapofis|zigapofis|ligamento amarelo)|sinovia\w*[^,]{0,20}cist
    lig-amarelo | Ligamento amarelo espessado ou hipertrofiado | ligamento\w* amarel\w*|(?:hipertrof|espessament)\w*[^,]{0,20}amarel
    baastrup | Contato interespinhoso (Baastrup) | baastrup|interespinh\w*[^,]{0,30}(?:contato|artros|osteoartros)
  co-est | Estenose e listese
    est-canal | Estenose do canal vertebral (graus) | estenos\w*[^,]{0,40}(?:canal|vertebral|raquian|central)|(?:reduc|estreitament)\w*[^,]{0,30}canal (?:vertebral|raquid|medular)|canal (?:vertebral )?estreit|canal estreito|(?:redu|compromet)\w*[^,]{0,30}calibre\w*[^,]{0,20}canal
    est-recesso | Estenose dos recessos laterais | recesso\w* laterais?[^,]{0,40}(?:estreit|reduc|estenos|obliter)|estenos\w*[^,]{0,30}recess|estreitament\w*[^,]{0,20}recess
    est-foram | Estenose foraminal | estenos\w*[^,]{0,30}foramin|(?:estreitament|reduc|obliterac)\w*[^,]{0,30}(?:foramin|forames)|forames? (?:de conjugacao|neurais?|intervertebrais?)[^,]{0,40}(?:estreit|reduz|obliter|estenos)|foramin\w*[^,]{0,25}(?:estreit|reduz|estenos)
    listese | Espondilolistese, anterolistese e retrolistese (Meyerding) | \w*listese|meyerding|escorregament\w*[^,]{0,20}vertebr|deslizament\w*[^,]{0,20}(?:vertebr|corpo)
    lise | Espondilólise (defeito da pars interarticularis) | espondilolise|pars interarticular|defeito\w* (?:da )?pars|lise istmica|\blise\b
  co-ali | Alinhamento e anomalias congênitas
    escoliose | Escoliose | escolios|cifoescolios|curvatura\w*[^,]{0,20}(?:lateral|escolio)|desvio\w* (?:lateral )?(?:da )?coluna|\bcobb\b
    lordose | Retificação, hiperlordose e cifose | retificac\w*[^,]{0,30}(?:lordose|cifose|coluna|curvatura)|(?:hiper|hipo)?(?:lordose|cifose)|inversao\w* da lordose
    transicao | Anomalias de segmentação e transição lombossacra | lombariz|sacraliz|vertebra\w* de transicao|transicional|segmentac\w+ (?:anomal|incomplet)|\bl6\b|hemivertebra|vertebra em borboleta|bloco vertebral|fusao congenita
  co-fx | Fraturas e trauma
    fx-comp | Fratura-compressão, acunhamento e colapso vertebral | fratur\w*[^,]{0,50}(?:compress|osteoporot|insuficiencia|fragilidade|acunhament)|acunhament|(?:colapso|achatament)\w*[^,]{0,40}(?:corpo vertebral|vertebra)|vertebra plana
    fx-explos | Fratura explosão, fratura de Chance e luxação | fratur\w*[^,]{0,40}(?:explos|chance|luxac|retropuls)|luxac\w*[^,]{0,30}(?:facet|vertebr)|retropulsao|fratur\w* instavel
    fx-vertebral | Fratura vertebral (corpo, arco, apófises, sacro) | ~fratur\w*[^,]{0,50}(?:vertebr|\bc[1-7]\b|\bt\d{1,2}\b|\bl[1-5]\b|sacr|coccix|apofis|lamina|pedicul|processo (?:transverso|espinhoso)|corpo vertebral)
    trauma-lig | Hematoma epidural espinhal e lesão ligamentar | hematoma\w*[^,]{0,20}(?:epidura|extradura)\w*[^,]{0,20}(?:espinh|raquian|canal)|lesao ligament\w*[^,]{0,30}(?:coluna|vertebr|longitudinal|interespinh)|edema\w*[^,]{0,20}(?:ligament|interespinh)
  co-osso | Lesões ósseas e medula óssea
    hemang-vert | Hemangioma vertebral | hemangioma\w*[^,]{0,40}(?:vertebr|coluna|\b[ctl]\d{1,2}\b)|(?:vertebr\w*|corpo vertebral)[^,]{0,30}hemangioma
    meta-vert | Lesões líticas, blásticas e metástases vertebrais | (?:metast|secundari|litic|blastic|osteolitic|osteoblastic)\w*[^,]{0,60}(?:vertebr|coluna|sacro|pedicul|\b[ctl]\d{1,2}\b)|(?:vertebr|coluna|pedicul)\w*[^,]{0,60}(?:metast|secundari|litic|blastic)|infiltrac\w+ ossea\w*[^,]{0,30}(?:difus|medula)|substituicao\w* (?:da )?medula ossea
    mieloma | Mieloma e plasmocitoma | mieloma|plasmocitoma
    osso-ind | Lesão óssea vertebral sem diagnóstico definido | ~(?:lesao|lesoes|formac\w+|nodul\w+|foco\w*)\w*[^,]{0,40}(?:vertebr|sacro|pedicul|lamina|arco posterior)|(?:lesao|lesoes|nodulo|foco)\w* (?:osse|litic|blastic|esclerotic)\w*
    osteopor | Osteopenia e osteoporose | osteopeni|osteopor|desmineraliz|rarefacao ossea
  co-inf | Infecção e inflamação
    espondilodisc | Espondilodiscite e osteomielite vertebral | espondilodiscit|discit|osteomielit\w*[^,]{0,30}(?:vertebr|coluna|corpo)|(?:vertebr|coluna)\w*[^,]{0,30}osteomielit|espondilit\w* (?:infecc|piogen|septic|tubercul)|mal de pott
    abscesso-epid | Abscesso epidural, empiema e coleção paravertebral | abscess\w*[^,]{0,40}(?:epidura|paravertebr|psoas|extradura)|(?:colec|flegmao|empiema)\w*[^,]{0,40}(?:epidura|paravertebr|psoas)
    espondiloartrite | Sacroiliíte e espondiloartrite | sacroiliit|sacroili\w*[^,]{0,40}(?:erosa|erosoes|edema|inflamat|anquilos|fusao)|espondilit\w* anquilos|espondiloartrit|espondiloartropatia|sindesmofit|anquilose|(?:edema|erosoes|erosao)\w*[^,]{0,30}sacroiliac
  co-med | Medula, cone e canal
    mielopatia | Compressão e alteração de sinal medular | mielopati|mielomalac|mielite|(?:hipersinal|alteracao de sinal|edema|lesao)\w*[^,]{0,30}(?:medula|medular|cordao medular)|medula\w*[^,]{0,30}(?:hipersinal|edema|alterac\w+ de sinal)|compressao\w*[^,]{0,25}(?:medula|medular)|(?:contato|indentac|deformidade|identa)\w*[^,]{0,30}(?:medula|cordao)
    siringo | Siringomielia e cavidades medulares | siringo|hidromieli|dilatacao\w* (?:do )?canal central
    cone-fio | Cone medular, filo terminal e disrafismo | medula presa|cone medular[^,]{0,30}(?:baix|abaixo|posicion)|filo terminal|lipoma\w*[^,]{0,30}(?:filo|intradural|lombossacr)|lipomielo|disrafi|espinha bifida|mielomeningocel
    tum-intradural | Lesões intradurais, intramedulares e extramedulares | (?:neurofibrom|meningiom|schwannom|neurinom|ependimom|astrocitom|hemangioblastom)\w*[^,]{0,50}(?:espinh|intradura|intramedular|extramedular|canal vertebral|raquian|medula|cone|cauda|raiz|\b[ctl]\d{1,2}\b|coluna)|(?:lesao|massa|tumor|formacao|nodulo|lesoes)\w*[^,]{0,40}(?:intramedular|extramedular|intradural|extradural)
    cauda-eq | Cauda equina, raízes e aracnoidite | cauda equina|aracnoidite|raizes\w*[^,]{0,30}(?:espess|agrup|realce)|realce\w*[^,]{0,20}(?:radicul|raizes)
  co-pos | Pós-operatório e dispositivos
    artrodese | Artrodese, hastes, parafusos e descompressão cirúrgica | artrodes|parafus|\bcages?\b|hastes? (?:de )?(?:fixacao|metalic|pedicul)|hastes? e parafus|fixacao\w*[^,]{0,20}(?:vertebr|pedicul|transpedic)|protese\w* (?:de )?disco|laminectom|laminoplast|discectom|foraminotom|fusao (?:vertebral|intersomatica|posterolateral)|espacador
    cimento | Cimento ósseo (vertebroplastia e cifoplastia) | vertebroplast|cifoplast|cimento (?:osseo|acrilico)|\bpmma\b
    pos-fibrose | Fibrose epidural, pseudomeningocele e alterações do saco dural | fibrose\w*[^,]{0,30}(?:epidura|peridura|periradicular)|cicatriz\w*[^,]{0,20}(?:epidura|peridura)|pseudomeningocel
  co-inc | Achados incidentais e fisiológicos
    tarlov | Cistos perineurais (Tarlov) | tarlov|cistos? perineurais?|cisto\w* (?:de )?(?:raiz|nervo)
    musc-paravert | Musculatura paravertebral: atrofia e infiltração gordurosa | muscul\w*[^,]{0,30}paravertebr|paravertebr\w*[^,]{0,30}(?:atrofi|gordur|infiltrac)|(?:atrofi|infiltrac|degeneracao) gordur\w*[^,]{0,30}(?:muscul|multifid|paraespinh)|multifid
`;
