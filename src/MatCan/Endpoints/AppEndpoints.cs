using System.Text.Json;
using System.Text.Json.Serialization;
using MatCan.Core.Documents;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services.Auth;
using MatCan.UiKit;
using MatPlatform;

namespace MatCan.Endpoints;

/// <summary>
/// The fixed interface for programs on other devices (docs/APPS-API.md): <c>/api/apps/v1</c>. The pages have their own endpoints, which change with them; here a word or a field is only ever added.
/// Signed in by the key of a device (<see cref="MatDeviceSignIn"/>), so there is no cookie and no antiforgery token. Thin like the others: the rules and the access checks are in the business layer.
/// </summary>
public static class AppEndpoints
{
    public const string Root = "/api/apps/v1";

    /// <summary>What this server can do for a program; one that does not find a word here hides the button for it.</summary>
    private static readonly string[] Can = ["list", "search", "create", "rename", "duplicate", "trash", "restore", "export", "import", "editor"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private sealed record CreateBody(string? Format, double? Width, double? Height, string? Unit, string? Name, long? SpaceId, long? FolderId);

    private sealed record NameBody(string? Name);

    private sealed record IdsBody(long[]? Ids);

    public static void MapAppEndpoints(this WebApplication app)
    {
        app.MapMatDeviceSignIn();

        var api = app.MapGroup(Root)
            .RequireAuthorization(p => p.AddAuthenticationSchemes(MatDeviceSignIn.Scheme).RequireAuthenticatedUser())
            .DisableAntiforgery()
            .AddEndpointFilter(AnswerProblemsAsync);

        api.MapGet("/capabilities", (Biz biz) => Answer(new { product = "MatCan", version = AppVersion.Current, can = Can, accountName = biz.User.Name, maxImportBytes = DesignPackageFormat.MaxFileBytes }));

        // -> { places: [{ id, kind: "personal" | "team", name, color, canCreate }] }: the areas of the person, their own first
        api.MapGet("/places", async (Biz biz) => Answer(new
        {
            places = (await SpaceLogic.MySpacesAsync(biz)).Select(s => new
            {
                id = s.Id, kind = s.Kind == SpaceKind.Team ? "team" : "personal", name = s.Name, color = s.Color, canCreate = s.MyRole is { } role && role != SpaceRole.Viewer,
            }),
        }));

        // ?scope=space|shared|recent|trash &spaceId= &folderId= &q= &sort=updated|name &offset= &limit= -> { folder?, items, total }
        api.MapGet("/designs", async (string? scope, long? spaceId, long? folderId, string? q, string? sort, int? offset, int? limit, Biz biz) =>
        {
            var place = scope switch { "shared" => ItemScope.Shared, "recent" => ItemScope.Recent, "trash" => ItemScope.Trash, _ => ItemScope.Space };
            var isSearch = !string.IsNullOrWhiteSpace(q);
            var byName = sort == "name";
            var page = await ItemLogic.QueryAsync(biz, new ItemQuery
            {
                Scope = place, SpaceId = spaceId ?? (place == ItemScope.Space && (folderId is null || isSearch) ? await biz.PersonalSpaceIdAsync() : null), FolderId = isSearch ? null : folderId, Recursive = isSearch, Q = q, Sort = byName ? "name" : "updated", Desc = !byName, ExcludeTemplates = place == ItemScope.Recent,
                // folders lead somewhere only while one looks through an area
                Kinds = place is ItemScope.Recent or ItemScope.Trash || isSearch ? [ItemKind.Design] : [ItemKind.Folder, ItemKind.Design],
                Skip = offset ?? 0, Take = limit ?? 60,
            });
            return Answer(new { folder = folderId is { } id && !isSearch ? await FolderAsync(biz, id) : null, items = page.Items.Select(Shape), total = page.Total });
        });

        api.MapGet("/designs/{id:long}/picture", async (long id, HttpContext http, Biz biz) =>
        {
            if (await DesignLogic.ThumbnailAsync(biz, id, http.Request.Query["v"].ToString()) is not { } picture)
            {
                return Results.NotFound();
            }

            http.Response.Headers.CacheControl = "private, no-cache";
            return Results.Bytes(picture.Bytes, "image/png", entityTag: new($"\"{picture.Hash}\""));
        });

        // The program sends the preview along with a design it brings: without one it would have no picture in the lists until somebody changes it.
        api.MapPost("/designs/{id:long}/picture", async (long id, HttpContext http, Biz biz) =>
        {
            using var picture = new MemoryStream();
            await http.Request.Body.CopyToAsync(picture, http.RequestAborted);
            await DesignLogic.SaveThumbnailAsync(biz, id, picture.ToArray());
            return Results.NoContent();
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(DesignLogic.MaxThumbnailBytes + 1024));

        // { format | width, height, unit, name?, spaceId?, folderId? } -> { id, name }: an empty design; it is in no list until something is drawn (as after a click on a format in the browser)
        api.MapPost("/designs", async (CreateBody body, Biz biz) =>
            Made(await DesignLogic.CreateFromFormatAsync(biz, body.Format, body.Width, body.Height, body.Unit, body.Name, body.SpaceId, body.FolderId, blank: true)));

        // ?spaceId= &folderId=, the bytes of a .dtx.json as the body -> { id, name, warnings }
        api.MapPost("/designs/import", async (long? spaceId, long? folderId, HttpContext http, Biz biz) =>
        {
            using var file = new MemoryStream();
            await http.Request.Body.CopyToAsync(file, http.RequestAborted);
            var imported = await DesignPackageLogic.ImportAsync(biz, file.ToArray(), spaceId, folderId);
            return Answer(new { id = imported.Design.Id, name = imported.Design.Name, warnings = imported.Warnings }, StatusCodes.Status201Created);
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(DesignPackageFormat.MaxFileBytes + 1024));

        api.MapGet("/designs/{id:long}/export", async (long id, Biz biz) =>
        {
            var (bytes, name) = await DesignPackageLogic.ExportAsync(biz, id);
            return Results.File(bytes, "application/json", name);
        });

        api.MapPost("/designs/{id:long}/rename", async (long id, NameBody body, Biz biz) => Answer(new { id, name = await DesignLogic.RenameAsync(biz, id, body.Name) }));

        api.MapPost("/designs/{id:long}/duplicate", async (long id, Biz biz) => Made(await DesignLogic.DuplicateAsync(biz, id)));

        // { ids } -> 204
        api.MapPost("/designs/trash", async (IdsBody body, Biz biz) =>
        {
            await ItemLogic.TrashAsync(biz, Refs(body));
            return Results.NoContent();
        });

        api.MapPost("/designs/restore", async (IdsBody body, Biz biz) =>
        {
            await ItemLogic.RestoreAsync(biz, Refs(body));
            return Results.NoContent();
        });

        // The window of the program shows the pages of the editor, which know people by their cookie: a session that ends with the device and opens nothing but the editor (AppWindow).
        api.MapPost("/browser", async (HttpContext http, SignInService signIn) =>
        {
            await signIn.StartDeviceSessionAsync(http, http.MatDevice()!, http.RequestAborted);
            return Results.NoContent();
        });
    }

    private static IResult Answer(object value, int status = StatusCodes.Status200OK) => Results.Json(value, Json, statusCode: status);

    private static IResult Made(Design design) => Answer(new { id = design.Id, name = design.Name }, StatusCodes.Status201Created);

    private static List<ItemRef> Refs(IdsBody body) => [.. (body.Ids ?? []).Distinct().Select(id => new ItemRef(ItemKind.Design, id))];

    private static async Task<object> FolderAsync(Biz biz, long id)
    {
        var place = await FolderLogic.PlaceAsync(biz, id);
        var way = await FolderLogic.BreadcrumbAsync(biz, id);
        return new { id, name = way[^1].Name, spaceId = way[^1].SpaceId, way = way.Select(f => new { id = f.Id, name = f.Name }), canCreate = place.CanEdit };
    }

    private static object Shape(ItemRow r) => new
    {
        kind = r.Kind == ItemKind.Folder ? "folder" : "design", id = r.Id, name = r.Name, changed = r.UpdateDate, trashed = r.TrashedDate, spaceId = r.SpaceId, spaceName = r.SpaceName, owner = r.Owner, color = r.Color,
        width = r.Kind == ItemKind.Design ? r.Width : (double?)null, height = r.Kind == ItemKind.Design ? r.Height : (double?)null, unit = r.Kind == ItemKind.Design ? r.Unit : null,
        // changes with the picture: what a program has kept under this word is still right
        picture = r.Kind == ItemKind.Design ? r.ThumbHash : null, canEdit = r.CanEdit, canManage = r.CanManage,
    };

    /// <summary>A sentence instead of an empty answer: the program shows it as it is.</summary>
    private static async ValueTask<object?> AnswerProblemsAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (BizException ex)
        {
            return Answer(new { message = ex.Message, field = ex.Field }, StatusCodes.Status400BadRequest);
        }
        catch (ForbiddenException ex)
        {
            return Answer(new { message = ex.Message }, StatusCodes.Status403Forbidden);
        }
        catch (NotFoundException ex)
        {
            return Answer(new { message = ex.Message }, StatusCodes.Status404NotFound);
        }
    }
}
