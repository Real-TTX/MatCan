using System.Reflection;
using System.Text.Json;
using MatCan.Core.Documents;
using MatCan.Data;
using MatCan.Data.Entities;
using MatCan.Logic;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Services;

/// <summary>
/// What a new account starts with: the folder "Beispiele" in the person's own area with four designs of their own (an invitation, a poster, an Instagram post, a business card), so "Meine Projekte" shows
/// from the first minute what the app is for. They are normal designs (no templates, revision 1) made from the embedded files <c>Demo/examples/*.json</c> and <c>*.png</c>, which
/// <c>tools/examples-build.js</c> writes from strong templates. The first administrator gets the example of the series (<see cref="DemoSeeder.SeedPersonalAsync"/>) in the same folder.
/// <para>
/// Called only where an account is made (setup, administrator, registration, invitation), never for an account that exists: a folder that somebody deleted does not come back. No visit is written, so
/// "Zuletzt verwendet" stays empty until the person opens something. It works in a scope of its own and never throws: an account without examples is a small loss, an account that could not be made is not.
/// </para>
/// </summary>
public static class ExampleSeeder
{
    public const string FolderName = "Beispiele";

    private const string ResourcePrefix = "MatCan.Demo.examples.";

    /// <summary>One example: the document as the validator writes it and the picture the tiles show (a saved picture, because the tile of a folder shows nothing else).</summary>
    public sealed record Example(string Name, string? Category, DesignDocument Document, string DocumentJson, byte[] Picture);

    // read once: the files are part of the assembly
    private static readonly Lazy<IReadOnlyList<Example>> Files = new(Read);

    /// <summary>The examples in the order of the folder.</summary>
    public static IReadOnlyList<Example> All => Files.Value;

    private static IReadOnlyList<Example> Read()
    {
        var assembly = Assembly.GetExecutingAssembly();
        var examples = new List<Example>();
        foreach (var resource in assembly.GetManifestResourceNames().Where(n => n.StartsWith(ResourcePrefix, StringComparison.Ordinal) && n.EndsWith(".json", StringComparison.Ordinal)).Order(StringComparer.Ordinal))
        {
            using var text = assembly.GetManifestResourceStream(resource)!;
            using var file = JsonDocument.Parse(text);
            var root = file.RootElement;
            var check = DocumentValidator.Validate(root.GetProperty("document").GetRawText());
            using var picture = assembly.GetManifestResourceStream(resource[..^".json".Length] + ".png");
            if (!check.Ok || check.Document is null || check.Json is null || picture is null)
            {
                throw new InvalidOperationException($"The example {resource} is not usable: {check.Error ?? "its picture is missing"}");
            }

            using var bytes = new MemoryStream();
            picture.CopyTo(bytes);
            examples.Add(new Example(root.GetProperty("name").GetString()!, root.GetProperty("category").GetString(), check.Document, check.Json, bytes.ToArray()));
        }

        return examples;
    }

    /// <summary>
    /// Gives a new account its examples. With <paramref name="series"/> (the first administrator) also the data list and the output job of the demo. Whatever goes wrong is logged and the account stays.
    /// </summary>
    public static async Task WelcomeAsync(IServiceProvider services, long userId, bool series = false)
    {
        var logger = services.GetRequiredService<ILoggerFactory>().CreateLogger("Examples");
        await WelcomeAsync(services.GetRequiredService<IServiceScopeFactory>(), logger, userId, series);
    }

    /// <summary>
    /// The same without waiting, for a registration: it must end as fast for a new address as for one that has an account already (<see cref="RegistrationLogic"/>), and the person signs in afterwards anyway.
    /// </summary>
    public static void WelcomeLater(IServiceProvider services, long userId)
    {
        var scopes = services.GetRequiredService<IServiceScopeFactory>();
        var logger = services.GetRequiredService<ILoggerFactory>().CreateLogger("Examples");
        // the request is over before the work is: nothing of it (its HttpContext) may flow along
        using (ExecutionContext.SuppressFlow())
        {
            _ = Task.Run(() => WelcomeAsync(scopes, logger, userId, false));
        }
    }

    private static async Task WelcomeAsync(IServiceScopeFactory scopes, ILogger logger, long userId, bool series)
    {
        // two steps with a database context each, so that a failure of the first leaves nothing behind that breaks the second
        await TryAsync(db => SeedAsync(db, userId), "The examples");
        if (series)
        {
            await TryAsync(async db => await DemoSeeder.SeedPersonalAsync(db, await db.User.FirstAsync(u => u.Id == userId), logger), "The example of the series");
        }

        async Task TryAsync(Func<DtDbContext, Task> action, string what)
        {
            try
            {
                using var scope = scopes.CreateScope();
                await action(scope.ServiceProvider.GetRequiredService<DtDbContext>());
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "{What} could not be added to the area of the new account {User}.", what, userId);
            }
        }
    }

    /// <summary>
    /// Adds the folder with the designs to the personal area of the person, all or nothing, and only to an area that never held anything (also nothing that was deleted): a second call does nothing.
    /// Returns how many designs were added.
    /// </summary>
    internal static async Task<int> SeedAsync(DtDbContext db, long userId, CancellationToken ct = default)
    {
        if (await db.User.Where(u => u.Id == userId).Select(u => u.PersonalSpaceId).FirstOrDefaultAsync(ct) is not { } space)
        {
            return 0;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM \"Space\" WHERE \"Id\" = {space} FOR UPDATE", ct);
        if (await db.Folder.IgnoreQueryFilters().AnyAsync(f => f.SpaceId == space, ct) || await db.Design.IgnoreQueryFilters().AnyAsync(d => d.SpaceId == space, ct)
            || await db.DataList.IgnoreQueryFilters().AnyAsync(l => l.SpaceId == space, ct) || await db.Asset.IgnoreQueryFilters().AnyAsync(a => a.SpaceId == space, ct))
        {
            return 0;
        }

        var folder = await FolderAsync(db, space, userId, ct);
        var now = DateTime.UtcNow;
        var added = new List<(Design Design, Example Example)>();
        foreach (var example in All)
        {
            var design = new Design
            {
                Name = example.Name,
                Category = example.Category,
                DocumentJson = example.DocumentJson,
                Revision = 1,
                Width = example.Document.Width,
                Height = example.Document.Height,
                Unit = example.Document.Unit,
                ThumbnailPng = example.Picture,
                ThumbnailHash = AssetLogic.Sha256Hex(example.Picture),
                SpaceId = space,
                FolderId = folder,
                // the browser shows the newest first: a little earlier each, so the order of the files is the order on the screen
                CreateDate = now.AddMilliseconds(-10 * added.Count),
                CreateUserId = userId,
            };
            design.Revisions.Add(new DesignRevision { Revision = 1, DocumentJson = example.DocumentJson, CreateUserId = userId });
            db.Design.Add(design);
            added.Add((design, example));
        }

        await db.SaveChangesAsync(ct);
        foreach (var (design, example) in added)
        {
            await AssetRefs.SyncAsync(db, ItemKind.Design, design.Id, AssetRefs.KeysOf(example.Document));
        }

        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return added.Count;
    }

    /// <summary>The id of the folder "Beispiele" at the top of an area; it is made when it is not there.</summary>
    internal static async Task<long> FolderAsync(DtDbContext db, long space, long userId, CancellationToken ct = default)
    {
        if (await db.Folder.Where(f => f.SpaceId == space && f.ParentId == null && f.TrashedDate == null && f.Name == FolderName).OrderBy(f => f.Id).Select(f => (long?)f.Id).FirstOrDefaultAsync(ct) is { } existing)
        {
            return existing;
        }

        var folder = new Folder { SpaceId = space, Name = FolderName, Path = "/", CreateUserId = userId };
        db.Folder.Add(folder);
        await db.SaveChangesAsync(ct);
        // the path holds the id, so it comes second; written without the change tracker, which would note the person who acts (an administrator) as the last one who changed the folder
        await db.Folder.Where(f => f.Id == folder.Id).ExecuteUpdateAsync(s => s.SetProperty(f => f.Path, $"/{folder.Id}/"), ct);
        return folder.Id;
    }
}
