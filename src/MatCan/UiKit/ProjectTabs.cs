namespace MatCan.UiKit;

/// <summary>The tabs of "Projekte" (one item of the menu): the person's own area, what was shared with them, their stars and the trash. Only on these four pages, not inside a folder.</summary>
public static class ProjectTabs
{
    /// <summary>The heading of the four pages: it stays while the tabs change, like the name of a team over the tabs of the team.</summary>
    public const string Heading = "Projekte";

    public const string Mine = "meine";
    public const string Shared = "freigegeben";
    public const string Starred = "stern";
    public const string Trash = "papierkorb";

    public static LinkTabsModel For(string active) => new(Heading,
    [
        new(Mine, "Meine Projekte", "/Projekte", "folder"),
        new(Shared, "Freigegeben", "/Freigegeben", "dt:share-2"),
        new(Starred, "Mit Stern", "/Mit-Stern", "star"),
        new(Trash, "Papierkorb", "/Papierkorb", "trash"),
    ], active);
}
