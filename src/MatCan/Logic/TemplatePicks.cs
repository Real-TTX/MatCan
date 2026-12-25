namespace MatCan.Logic;

/// <summary>
/// The row of templates on the start page: picked by hand, twelve for every month, in the order they are shown. Somebody LOOKED at every one of them: a rule (one per occasion, the first of the
/// alphabet) brought up pale cards and forms, and the first pictures a person sees decide what they think the app can do. About half of a month is what people make around that time (the invitations
/// and posters a few weeks before the day itself), the rest are strong ones for every day. Neighbours differ in format, in ground (light, dark) and in colour.
/// </summary>
/// <remarks>
/// A key is the slug of a file in <c>Demo/templates</c> (<c>Design.TemplateKey</c>); a test keeps every key alive and every month at twelve. Never a template for a bereavement: nobody wants to be
/// greeted by one. To change a month: render the candidates (<c>node tools/templates-sheet.js --only slug,slug --out sheet.png</c>), look, swap the key.
/// </remarks>
public static class TemplatePicks
{
    /// <summary>How many the row shows.</summary>
    public const int Shown = 12;

    /// <summary>The occasion that is never in the row, not even when it has to be filled up.</summary>
    public const string NeverOccasion = "Trauer";

    private static readonly string[][] Months =
    [
        // January: the turn of the year, then the carnival parties
        ["neujahrskarte-feuerwerk", "kindergeburtstag-dino", "fasching-karneval-maskenball", "neujahrskarte-gluecksbringer", "silvester-prosit", "flyer-lieferdienst-pizzaservice",
         "filmabend-eintrittskarte", "party-80er-sunset", "geburtsanzeige-blumenkranz", "visitenkarte-modern", "plakat-typo-riesenwort", "save-the-date-jung-modern"],
        // February: carnival, Valentine's day, the first Easter bazaar
        ["fasching-karneval-maskenball", "valentinstag-modern", "party-90er-fenster", "fasching-karneval-narrenkappe", "party-neon", "kindergeburtstag-einhorn",
         "flyer-osterbasar-bildkopf", "metal-geburtstag-festival", "save-the-date-jung-modern", "cocktailparty-tropisch", "visitenkarte-modern", "flyer-lieferdienst-pizzaservice"],
        // March: Easter
        ["osterkarte-bunte-eier", "flyer-osterbasar-plakativ", "kindergeburtstag-dschungel-einladung", "osterkarte-hase", "flyer-konzert-buehne", "flyer-flohmarkt-plakativ",
         "save-the-date-tropisch", "party-80er-sunset", "geburtsanzeige-blumenkranz", "visitenkarte-modern", "plakat-typo-riesenwort", "housewarming-schluessel"],
        // April: Easter, the first runs and markets outside, Mother's day ahead
        ["osterkarte-bunte-eier", "flyer-lauf-kontrast", "save-the-date-jung-modern", "flyer-osterbasar-bildkopf", "housewarming-schluessel", "muttertagskarte-blumengruss",
         "plakat-event-festival", "kindergeburtstag-dino", "flyer-lieferdienst-pizzaservice", "etikett-rund-stempel", "flyer-veranstaltung-typografisch", "visitenkarte-modern"],
        // May: Mother's day, Father's day, weddings
        ["muttertagskarte-herz", "save-the-date-elegant-schwarz", "kindergeburtstag-einhorn", "hochzeit-danksagung-goldene-hochzeit", "vatertagskarte-held", "flyer-flohmarkt-plakativ",
         "muttertagskarte-blumengruss", "plakat-event-festival", "save-the-date-tropisch", "grillfest-bbq", "visitenkarte-modern", "party-80er-neon"],
        // June: summer parties, barbecues, school fairs
        ["sommerfest-strand", "grillfest-bbq", "kindergeburtstag-dino", "plakat-event-festival", "gartenparty-wimpel", "cocktailparty-tropisch",
         "sommerfest-tropisch", "save-the-date-jung-modern", "flyer-schulfest-bildkopf", "danke-blumen", "flyer-konzert-buehne", "visitenkarte-modern"],
        // July: the middle of the summer
        ["sommerfest-tropisch", "gartenparty-wimpel", "grill-und-chill-kreide", "kindergeburtstag-dschungel-einladung", "party-80er-sunset", "cocktailparty-tropisch",
         "sommerfest-sonnig", "flyer-konzert-retro", "flyer-flohmarkt-plakativ", "visitenkarte-modern", "save-the-date-tropisch", "etikett-rund-stempel"],
        // August: the last barbecues, the first day at school, wine
        ["sommerfest-strand", "grillfest-bbq", "einschulung-schultuete", "gartenparty-daemmerung", "save-the-date-jung-modern", "cocktailparty-tropisch",
         "einschulung-tafel", "flyer-weinfest-typo-plakat", "party-neon", "kindergeburtstag-einhorn", "flyer-lieferdienst-pizzaservice", "visitenkarte-modern"],
        // September: school, Oktoberfest, wine
        ["flyer-oktoberfest-bildkopf", "einschulung-schultuete", "weinprobe-wein-und-kaese", "flyer-flohmarkt-plakativ", "oktoberfest-lebkuchenherz", "flyer-veranstaltung-typografisch",
         "kindergeburtstag-dino", "flyer-weinfest-typo-plakat", "flyer-konzert-buehne", "einschulung-tafel", "visitenkarte-modern", "hochzeit-danksagung-goldene-hochzeit"],
        // October: Halloween, wine, the lanterns of St Martin's day ahead
        ["halloween-suesses-oder-saures", "weinprobe-wein-und-kaese", "oktoberfest-brezel", "flyer-laternenumzug-kontrast", "kindergeburtstag-einhorn", "metal-geburtstag-festival",
         "flyer-weinfest-typo-plakat", "flyer-oktoberfest-bildkopf", "plakat-typo-riesenwort", "party-90er-fenster", "visitenkarte-modern", "flyer-lieferdienst-pizzaservice"],
        // November: lanterns, Christmas markets, the first Christmas cards
        ["flyer-weihnachtsmarkt-instagram-karte", "weihnachtskarte-tannengruen", "flyer-laternenumzug-schmal", "weihnachtspostkarte-schneeflocken", "plakat-typo-riesenwort", "weihnachtsfeier-gemuetlich",
         "metal-geburtstag-festival", "kindergeburtstag-dschungel-einladung", "etikett-rund-stempel", "filmabend-eintrittskarte", "save-the-date-jung-modern", "visitenkarte-modern"],
        // December: Christmas, New Year's Eve
        ["weihnachtskarte-tannengruen", "silvester-prosit", "weihnachtspostkarte-retro-rot", "flyer-weihnachtsmarkt-klassisch", "neujahrskarte-feuerwerk", "etikett-rund-stempel",
         "weihnachtskarte-rot-gold", "kindergeburtstag-dino", "weihnachtsfeier-tanne", "save-the-date-jung-modern", "flyer-lieferdienst-pizzaservice", "visitenkarte-modern"],
    ];

    /// <summary>Good in every season: they step in for a pick that somebody deleted (or that a small library never had).</summary>
    public static IReadOnlyList<string> Always { get; } =
        ["plakat-event-festival", "kindergeburtstag-dino", "party-neon", "flyer-flohmarkt-plakativ", "save-the-date-jung-modern", "flyer-lieferdienst-pizzaservice", "danke-blumen", "party-80er-sunset",
         "visitenkarte-modern", "geburtsanzeige-blumenkranz", "metal-geburtstag-festival", "housewarming-schluessel", "flyer-konzert-buehne", "etikett-rund-stempel", "plakat-typo-riesenwort",
         "kindergeburtstag-einhorn", "flyer-veranstaltung-typografisch", "flyer-konzert-retro", "cocktailparty-tropisch", "filmabend-eintrittskarte"];

    /// <summary>The twelve keys of a month (1 to 12), in the order they are shown.</summary>
    public static IReadOnlyList<string> ForMonth(int month) => Months[Math.Clamp(month, 1, 12) - 1];

    /// <summary>
    /// The row for today: the picks of the month, then <see cref="Always"/> for the ones that are missing, then the first template of every family that is left (a library that somebody emptied and
    /// filled with their own). Each row carries the number of variants of its family.
    /// </summary>
    public static async Task<List<DesignRow>> RowAsync(Biz biz, int take, DateTime today)
    {
        if (take <= 0)
        {
            return [];
        }

        var families = await TemplateLogic.FamiliesAsync(biz);
        var byKey = families.SelectMany(f => f.Variants)
            .Where(v => v.TemplateKey is not null && v.SpaceId is null)
            .GroupBy(v => v.TemplateKey!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
        var picked = new List<DesignRow>();
        foreach (var key in ForMonth(today.Month).Concat(Always).Distinct(StringComparer.Ordinal))
        {
            if (picked.Count < take && byKey.TryGetValue(key, out var row))
            {
                picked.Add(row);
            }
        }

        foreach (var family in families.Where(f => f.Occasion != NeverOccasion))
        {
            if (picked.Count < take && !picked.Any(p => family.Variants.Any(v => v.Id == p.Id)))
            {
                picked.Add(family.First);
            }
        }

        return picked;
    }
}
