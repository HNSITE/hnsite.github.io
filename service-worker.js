const CACHE_NAME =
  "hnsite-cache-v10";


const APP_SHELL = [
  "./",
  "./index.html",
  "./channels.html",
  "./app.html",
  "./bingo.html",
  "./bingo-room.html",
  "./kill.html",
  "./assets/styles.css",
  "./assets/design.css",
  "./assets/desktop.css",
  "./js/theme.js",
  "./manifest.webmanifest"
];


self.addEventListener(
  "install",
  (event) => {

    event.waitUntil(
      caches
        .open(
          CACHE_NAME
        )
        .then(
          (cache) =>
            cache.addAll(
              APP_SHELL
            )
        )
        .catch(
          () =>
            undefined
        )
    );


    self.skipWaiting();
  }
);


self.addEventListener(
  "activate",
  (event) => {

    event.waitUntil(
      caches
        .keys()
        .then(
          (keys) =>
            Promise.all(
              keys
                .filter(
                  (key) =>
                    key !==
                    CACHE_NAME
                )
                .map(
                  (key) =>
                    caches.delete(
                      key
                    )
                )
            )
        )
    );


    self.clients.claim();
  }
);


self.addEventListener(
  "fetch",
  (event) => {

    if (
      event.request.method !==
      "GET"
    ) {
      return;
    }


    const url =
      new URL(
        event.request.url
      );


    if (
      url.origin !==
      self.location.origin
    ) {
      return;
    }


    event.respondWith(
      fetch(
        event.request
      )
        .then(
          (response) => {

            /* 404 같은 오류 응답은 캐시에 남기지 않는다. */
            if (response.ok) {

              const clone =
                response.clone();


              caches
                .open(
                  CACHE_NAME
                )
                .then(
                  (cache) =>
                    cache.put(
                      event.request,
                      clone
                    )
                )
                .catch(
                  () =>
                    undefined
                );
            }


            return response;
          }
        )
        .catch(
          async () => {

            const cached =
              await caches.match(
                event.request
              );

            if (cached) {
              return cached;
            }


            /*
             * 대체 화면은 페이지 이동에만 사용한다.
             * JS·CSS·이미지 요청에 HTML을 돌려주지 않는다.
             */
            if (event.request.mode === "navigate") {

              const fallback =
                await caches.match(
                  "./channels.html"
                );

              if (fallback) {
                return fallback;
              }
            }


            return Response.error();
          }
        )
    );
  }
);