/* PD2 mundtlig – billedopgave husket fra en rigtig prøve (køkken + frivilligt arbejde) */
(function () {
  PD2.SPEAKING_PICTURE = PD2.SPEAKING_PICTURE || [];
  PD2.SPEAKING_PICTURE.push({
    id: "pd2-r1", title: "Arbejde og frivilligt arbejde (fra prøven)", real: false, year: 2026,
    pictures: [
      { img: "images/pd2-2021-n/travlt-paa-arbejde-1.jpg", credit: "Illustration: Niels Roland (fra Prøve i Dansk 2)", alt: "Fire kokke med kokkehuer har travlt i et restaurantkøkken: to skærer grøntsager ved et stort bord, en rører i en gryde ved komfuret, og chefkokken i baggrunden råber og peger", words: ["kok", "restaurantkøkken", "skære grøntsager", "chefkok", "travlt"] },
      { scene: "👩 🤝 👵\n🛍️ 🛍️ 🛒\nEn ung kvinde hjælper en ældre dame med at bære tunge indkøbsposer fra supermarkedet.", words: ["frivillig", "hjælpe", "ældre dame", "tunge poser", "supermarked"] }
    ],
    interview: [
      "Vil du godt beskrive billedet med køkkenet?",
      "Vil du godt beskrive billedet med den unge kvinde og den ældre dame?",
      "Har du arbejde eller praktik? Har du travlt?",
      "Har du prøvet at lave frivilligt arbejde eller hjælpe en ældre person?",
      "Hvorfor tror du, at mange danskere laver frivilligt arbejde?"
    ],
    talk: [
      { who: "mediator", say: "Hvordan kan vi hjælpe ældre mennesker i hverdagen? Tal sammen og prøv at blive enige." },
      { who: "partner", say: "Jeg synes, man kan hjælpe med at handle ind og bære tunge poser. Hvad synes du?" },
      { who: "partner", say: "Man kan også besøge dem og drikke en kop kaffe, så de ikke er ensomme. Er du enig?" },
      { who: "partner", say: "Skal man få penge for at hjælpe, eller skal det være frivilligt? Hvad tænker du?" },
      { who: "mediator", say: "Hvad er det vigtigste, man kan gøre for ældre? Bliv enige om én ting." }
    ],
    phrases: ["På billedet kan jeg se …", "Det ser ud til, at …", "Jeg tror, at …", "Man kan hjælpe ved at …", "Det er godt, fordi …", "Er du enig?"]
  });

  PD2.ORAL_SAMPLES = PD2.ORAL_SAMPLES || {};
  PD2.ORAL_SAMPLES["pd2-r1"] = {
    d: ["På billedet kan jeg se et køkken i en restaurant. Fire kokke arbejder. To skærer grøntsager, og en laver mad ved komfuret. Chefkokken står bagved og peger. Det ser ud til, at de har meget travlt.",
        "På billedet kan jeg se en ung kvinde og en ældre dame. Den unge kvinde hjælper damen med at bære tunge poser fra supermarkedet. Jeg tror, at hun er frivillig. Damen ser glad ud."],
    q: ["Fire kokke har travlt i et køkken. De skærer grøntsager og laver mad.",
        "En ung kvinde hjælper en ældre dame med at bære tunge poser.",
        "Ja, jeg arbejder i et køkken. Vi har meget travlt om aftenen og i weekenden.",
        "Ja, jeg har hjulpet min nabo. Hun er gammel, så jeg bar hendes poser op ad trappen.",
        "Jeg tror, det er fordi, de gerne vil hjælpe andre. Det giver glæde, og man møder nye mennesker."],
    t: ["Jeg synes, vi kan handle ind for dem og bære poserne hjem.",
        "Det synes jeg også. Mange ældre er alene, og et besøg gør dem glade.",
        "Jeg er enig med dig. Man kan også gå en tur eller spille kort sammen.",
        "Jeg synes, det skal være frivilligt. Så hjælper man, fordi man har lyst.",
        "Vi er enige om, at det vigtigste er at besøge dem, så de ikke er ensomme."]
  };

  PD2.ORAL_SAMPLES_EN = PD2.ORAL_SAMPLES_EN || {};
  PD2.ORAL_SAMPLES_EN["pd2-r1"] = {
    d: ["In the picture I can see a kitchen in a restaurant. Four cooks are working. Two are cutting vegetables, and one is cooking at the stove. The head chef is standing behind them and pointing. It looks like they are very busy.",
        "In the picture I can see a young woman and an elderly lady. The young woman is helping the lady carry heavy bags from the supermarket. I think she is a volunteer. The lady looks happy."],
    q: ["Four cooks are busy in a kitchen. They are cutting vegetables and cooking.",
        "A young woman is helping an elderly lady carry heavy bags.",
        "Yes, I work in a kitchen. We are very busy in the evening and at the weekend.",
        "Yes, I have helped my neighbour. She is old, so I carried her bags up the stairs.",
        "I think it is because they want to help others. It gives joy, and you meet new people."],
    t: ["I think we can do the shopping for them and carry the bags home.",
        "I think so too. Many elderly people are alone, and a visit makes them happy.",
        "I agree with you. You can also go for a walk or play cards together.",
        "I think it should be voluntary. Then you help because you want to.",
        "We agree that the most important thing is to visit them, so they are not lonely."]
  };
  PD2.SPEAKING_PICTURE.push({
    id: "pd2-r2", title: "At lære noget nyt: sprogskole og køreskole (fra prøven)", real: false, year: 2026,
    pictures: [
      { img: "images/pd2-2022-m/at-laere-dansk-2.jpg", credit: "Illustration: Niels Roland (fra Prøve i Dansk 2)", alt: "Voksne kursister fra mange lande sidder ved borde på en sprogskole og arbejder sammen med bøger og computer, mens læreren står og smiler", words: ["sprogskole", "kursister", "læreren", "lære dansk", "arbejde sammen"] },
      { scene: "🚗 👨‍🏫 🧑\n🛣️ 🚦 🅻\nEn ung mand kører bil med en kørelærer fra en køreskole. Læreren sidder ved siden af og hjælper.", words: ["køreskole", "kørelærer", "køretime", "kørekort", "nervøs"] }
    ],
    interview: [
      "Vil du godt beskrive billedet fra sprogskolen?",
      "Vil du godt beskrive billedet fra køreskolen?",
      "Hvordan lærer du dansk? Hvad er svært?",
      "Har du kørekort? Hvordan lærte du at køre bil?",
      "Hvorfor er det vigtigt at have kørekort i Danmark?"
    ],
    talk: [
      { who: "mediator", say: "Hvad er den bedste måde at lære noget nyt på? Tal sammen og prøv at blive enige." },
      { who: "partner", say: "Jeg synes, det er bedst at have en god lærer, som kan forklare tingene. Hvad synes du?" },
      { who: "partner", say: "Man skal også øve sig hver dag, ellers glemmer man det. Er du enig?" },
      { who: "partner", say: "Er det bedre at lære alene på nettet eller sammen med andre? Hvad tænker du?" },
      { who: "mediator", say: "Hvad er det vigtigste, når man skal lære noget nyt? Bliv enige om én ting." }
    ],
    phrases: ["På billedet kan jeg se …", "Det ser ud til, at …", "Det er svært at …, fordi …", "Jeg lærte at … ved at …", "Det vigtigste er at …", "Er du enig?"]
  });
  PD2.ORAL_SAMPLES["pd2-r2"] = {
    d: ["På billedet kan jeg se en klasse på en sprogskole. Kursisterne kommer fra mange lande. De sidder ved borde og arbejder sammen med bøger og en computer. Læreren står og smiler. Det ser ud til, at de har det godt.",
        "På billedet kan jeg se en ung mand, der kører bil. Han har en køretime. Kørelæreren sidder ved siden af og hjælper ham. Jeg tror, at manden er lidt nervøs, men han vil gerne have kørekort."],
    q: ["Kursister fra mange lande lærer dansk på en sprogskole. De arbejder sammen.",
        "En ung mand har en køretime med en kørelærer.",
        "Jeg går på sprogskole to dage om ugen. Det er svært at tale hurtigt og forstå danskerne.",
        "Ja, jeg har kørekort. Jeg gik på køreskole og havde mange køretimer. Teorien var svær på dansk.",
        "Det er vigtigt, fordi man kan køre på arbejde og handle ind. På landet er der ikke så mange busser."],
    t: ["Jeg synes, det er bedst med en god lærer, som kan forklare tingene.",
        "Det synes jeg også. Hvis man ikke øver sig, glemmer man det hurtigt.",
        "Jeg er enig med dig. Man kan øve sig lidt hver dag, fx ti minutter.",
        "Jeg synes, det er bedst sammen med andre, for så kan man tale og hjælpe hinanden.",
        "Vi er enige om, at det vigtigste er at øve sig hver dag."]
  };
  PD2.ORAL_SAMPLES_EN["pd2-r2"] = {
    d: ["In the picture I can see a class at a language school. The students come from many countries. They are sitting at tables and working together with books and a computer. The teacher is standing and smiling. It looks like they are having a good time.",
        "In the picture I can see a young man driving a car. He has a driving lesson. The driving instructor is sitting next to him and helping him. I think the man is a bit nervous, but he really wants a driving licence."],
    q: ["Students from many countries are learning Danish at a language school. They are working together.",
        "A young man has a driving lesson with a driving instructor.",
        "I go to language school two days a week. It is difficult to speak fast and understand the Danes.",
        "Yes, I have a driving licence. I went to driving school and had many lessons. The theory was difficult in Danish.",
        "It is important, because you can drive to work and go shopping. In the countryside there are not so many buses."],
    t: ["I think it is best with a good teacher who can explain things.",
        "I think so too. If you do not practise, you forget it quickly.",
        "I agree with you. You can practise a little every day, for example ten minutes.",
        "I think it is best together with others, because then you can talk and help each other.",
        "We agree that the most important thing is to practise every day."]
  };
})();
