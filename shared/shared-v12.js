
//##################################################################
// EVERYDAY SAINTS
// SHARED NAVIGATION AND FOOTER SYSTEM
// V12
//##################################################################
//
// Purpose:
//
// Loads the shared top navigation and footer into each
// participating page.
//
// Components:
// - /shared/topnav.html
// - /shared/footernav.html
//
// Styling:
// - /shared/shared.css
//
// Requirements:
//
// Each participating page must contain:
//
// <div id="shared-topnav"></div>
// <div id="shared-footernav"></div>
//
// The shared stylesheet must be linked in the page's head.
//
// The title, branding, rotating logo and page-specific functionality
// remain independent; the existing fixed ad slots share house artwork.
//
//##################################################################


//==================================================================
// 01. LOAD SHARED COMPONENT
//==================================================================
//
// Retrieves an HTML component and inserts it into its
// designated placeholder.
//
//==================================================================

async function loadSharedComponent(elementId, filePath) {

  const container = document.getElementById(elementId);

  if (!container) {
    console.warn(
      "Shared component placeholder not found:",
      elementId
    );
    return false;
  }

  try {

    const response = await fetch(filePath);

    if (!response.ok) {
      throw new Error(
        "HTTP " + response.status
      );
    }

    container.innerHTML = await response.text();

    return true;

  } catch (error) {

    console.error(
      "Unable to load shared component:",
      filePath,
      error
    );

    return false;

  }

}


//==================================================================
// 02. INITIALIZE SHARED NAVIGATION
//==================================================================
//
// Activates the Topics button and Search field after
// the shared navigation HTML has been inserted.
//
// On informational pages, these controls redirect
// visitors to the homepage.
//
// The homepage can retain its own Topics and Search
// handlers.
//
//==================================================================

function initializeSharedNavigation() {

  const topicsButton =
    document.getElementById("topicsButton");

  const searchInput =
    document.getElementById("searchInput");

  const isHomepage =
    window.location.pathname === "/" ||
    window.location.pathname === "/index.html" ||
    window.location.pathname === "/index2.html";


  //==============================================================
  // 02.1 TOPICS BUTTON
  //==============================================================

  if (topicsButton && !isHomepage) {

    topicsButton.addEventListener("click", function () {

      window.location.href =
        (window.location.pathname.endsWith("2.html") ? "/index2.html" : "/index.html") + "?topics=open";

    });

  }


  //==============================================================
  // 02.2 SEARCH FIELD
  //==============================================================

  if (searchInput && !isHomepage) {

    searchInput.addEventListener(
      "keydown",
      function (event) {

        if (event.key !== "Enter") {
          return;
        }

        const searchTerm =
          searchInput.value.trim();

        if (!searchTerm) {
          return;
        }

        window.location.href =
          (window.location.pathname.endsWith("2.html") ? "/index2.html" : "/index.html") + "?search=" +
          encodeURIComponent(searchTerm);

      }
    );

  }

}


//==================================================================
// 03.0 SEARCHME.GAMES HOUSE ADVERTISING
//==================================================================
//
// Preserve the existing fixed slots. Browser media selection switches
// artwork at exactly the same breakpoints as the page layouts.
// Keep the links direct and independent of the feed and mail services.
//
//==================================================================

function initializeHouseAds() {
  const placements = [
    {
      id: "ad-bottom",
      mobileMedia: "(max-width: 700px), (max-width: 900px) and (orientation: landscape)",
      desktop: "/images/ads/sm-bottom-desktop.png",
      mobile: "/images/ads/sm-bottom-mobile.png",
      width: 728,
      height: 90
    },
    {
      id: "ad-right",
      mobileMedia: "(max-width: 900px) and (orientation: landscape)",
      desktop: "/images/ads/sm-side-desktop.png",
      mobile: "/images/ads/sm-side-mobile.png",
      width: 160,
      height: 600
    }
  ];

  for (const placement of placements) {
    const slot = document.getElementById(placement.id);
    if (!slot || slot.querySelector(".es-house-ad")) continue;

    const link = document.createElement("a");
    link.className = "es-house-ad";
    link.href = "https://searchme.games/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.referrerPolicy = "no-referrer";
    link.setAttribute("aria-label", "SearchMe.games — free word search games. Opens in a new tab.");

    const picture = document.createElement("picture");
    const mobile = document.createElement("source");
    mobile.media = placement.mobileMedia;
    mobile.srcset = placement.mobile;

    const image = document.createElement("img");
    image.src = placement.desktop;
    image.alt = "SearchMe.games. Free word search games. Play free.";
    image.width = placement.width;
    image.height = placement.height;

    picture.append(mobile, image);
    link.append(picture);
    slot.replaceChildren(link);
    slot.classList.add("es-house-ad-slot");
  }
}


//==================================================================
// 03. INITIALIZE SHARED COMPONENTS
//==================================================================
//
// Loads both components after the page's HTML is ready.
//
// Navigation functionality is initialized only after
// the navigation HTML has finished loading.
//
//==================================================================

async function initializeSharedComponents() {

  // Ads must not depend on navigation or API availability.
  initializeHouseAds();

  const navigationLoaded =
    await loadSharedComponent(
      "shared-topnav",
      "/shared/topnav.html"
    );

  if (navigationLoaded) {
    initializeSharedNavigation();
    document.dispatchEvent(new Event("sharednavready"));
  }

  await loadSharedComponent(
    "shared-footernav",
    "/shared/footernav.html"
  );

}


//==================================================================
// 04. START SHARED SYSTEM
//==================================================================

if (document.readyState === "loading") {

  document.addEventListener(
    "DOMContentLoaded",
    initializeSharedComponents
  );

} else {

  initializeSharedComponents();

}


//==================================================================
// END SHARED SYSTEM
//==================================================================

