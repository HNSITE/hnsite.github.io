const CACHE_NAME =
  "hnsite-cache-v16";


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
              APP_SHELL.map(
                (path) =>
                  new Request(
                    path,
                    { cache: "reload" }
                  )
              )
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


    /*
     * GitHub Pages는 파일을 브라우저에 10분간 보관하라고 알려 준다.
     * 그대로 두면 새로 올린 파일이 10분 동안 안 보일 수 있어서,
     * 열 때마다 서버에 새 것인지 먼저 물어본다. (바뀐 게 없으면 304로 짧게 끝난다.)
     */
    event.respondWith(
      fetch(
        event.request,
        { cache: "no-cache" }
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