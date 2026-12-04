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
})();
