import { describe, expect, it } from "vitest";
import { clean, pickCommons, pickOpenverse } from "../../scripts/fill-missing-photos";

const page = (title: string, license: string, extra: object = {}) => ({
  title,
  index: 1,
  imageinfo: [{ thumburl: "https://upload.wikimedia.org/x/500px-a.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/" + title, extmetadata: { LicenseShortName: { value: license }, Artist: { value: "<a>Jane</a>" } }, ...extra }],
});

describe("fill-missing-photos", () => {
  it("cleans tour wording out of a search term", () => {
    expect(clean("Grand Palace & Wat Phra Kaew (Emerald Buddha) guided tour")).toBe("Grand Palace Wat Phra Kaew");
  });

  it("takes a freely licensed Commons photo whose file name mentions the term", () => {
    const hit = pickCommons({ query: { pages: [page("File:Qaitbay Citadel Alexandria.jpg", "CC BY-SA 4.0")] } }, "Qaitbay Citadel");
    expect(hit).toMatchObject({ source: "Wikimedia Commons", credit: "Jane", license: "CC BY-SA 4.0" });
  });

  it("rejects non-free, non-photo and unrelated Commons files", () => {
    const pages = [
      page("File:Qaitbay Citadel.jpg", "All rights reserved"),
      page("File:Qaitbay Citadel map.jpg", "CC BY 4.0"),
      page("File:Qaitbay Citadel.svg", "CC BY 4.0"),
      page("File:Sunset over a beach.jpg", "CC BY 4.0"),
    ];
    expect(pickCommons({ query: { pages } }, "Qaitbay Citadel")).toBeNull();
  });

  it("takes an Openverse result with a derivable licence and credits the creator", () => {
    const hit = pickOpenverse({ results: [{ thumbnail: "https://api.openverse.org/t", title: "Nile", creator: "Ann", license: "by-sa", license_version: "2.0", foreign_landing_url: "https://flickr.com/1" }] });
    expect(hit).toMatchObject({ source: "Openverse", credit: "Ann", license: "CC BY-SA 2.0", page: "https://flickr.com/1" });
  });

  it("skips no-derivatives Openverse results", () => {
    expect(pickOpenverse({ results: [{ thumbnail: "https://x", license: "by-nd", title: "a" }] })).toBeNull();
  });
});
