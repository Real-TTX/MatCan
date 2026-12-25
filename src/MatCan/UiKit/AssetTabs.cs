namespace MatCan.UiKit;

/// <summary>The tabs of "Bilder": the person's own pictures first, what the app ships second (one page, <c>/Assets</c>, with <c>?art=mitgeliefert</c> for the second).</summary>
public static class AssetTabs
{
    public const string Mine = "meine";
    public const string BuiltIn = "mitgeliefert";

    public const string BuiltInUrl = "/Assets?art=" + BuiltIn;

    public static LinkTabsModel For(string active) => new("Bilder",
    [
        new(Mine, "Meine Bilder", "/Assets", "image"),
        new(BuiltIn, "Mitgeliefert", BuiltInUrl, "dt:shapes"),
    ], active);
}
