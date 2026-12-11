{
  description = "Chinese prose & fiction anti-AI-slop toolkit, CLI, and Antigravity plugin.";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs supportedSystems;
      pkgMeta = builtins.fromJSON (builtins.readFile ./package.json);
      runtimeFileset = nixpkgs.lib.fileset.unions (
        map (p: ./. + "/${p}") ([ "package.json" ] ++ pkgMeta.files)
      );
    in
    {
      packages = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          inherit (pkgs) lib;
          nodejs = pkgs.nodejs_24;
          runtimeSrc = lib.fileset.toSource {
            root = ./.;
            fileset = runtimeFileset;
          };
          zhAntiSlop = pkgs.stdenvNoCC.mkDerivation {
            pname = pkgMeta.name;
            version = pkgMeta.version;
            src = runtimeSrc;

            nativeBuildInputs = [ pkgs.makeWrapper ];

            dontBuild = true;

            installPhase = ''
              runHook preInstall

              mkdir -p "$out/lib/zh-anti-slop" "$out/bin"
              cp -r . "$out/lib/zh-anti-slop/"

              makeWrapper "${lib.getExe nodejs}" "$out/bin/zh-anti-slop" \
                --add-flags "$out/lib/zh-anti-slop/dist/cli.mjs"

              makeWrapper "${lib.getExe nodejs}" "$out/bin/zh-anti-slop-mcp" \
                --add-flags "$out/lib/zh-anti-slop/dist/mcp.mjs"

              runHook postInstall
            '';

            doInstallCheck = true;
            installCheckPhase = ''
              runHook preInstallCheck
              "$out/bin/zh-anti-slop" presets --json | grep -q '"fiction"'
              runHook postInstallCheck
            '';

            meta = {
              description = pkgMeta.description;
              license = lib.licenses.mit;
              mainProgram = "zh-anti-slop";
              platforms = nodejs.meta.platforms;
            };
          };
        in
        {
          default = zhAntiSlop;
          zh-anti-slop = zhAntiSlop;
        }
      );

      apps = forAllSystems (
        system:
        let
          pkg = self.packages.${system}.zh-anti-slop;
          cliApp = {
            type = "app";
            program = "${pkg}/bin/zh-anti-slop";
            meta = {
              description = pkgMeta.description;
            };
          };
        in
        {
          default = cliApp;
          zh-anti-slop = cliApp;
          mcp = {
            type = "app";
            program = "${pkg}/bin/zh-anti-slop-mcp";
            meta = {
              description = "ZH Anti-Slop MCP server (stdio)";
            };
          };
        }
      );

      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShellNoCC {
            packages = [
              pkgs.nodejs_24
              pkgs.pnpm
            ];
          };
        }
      );

      checks = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          inherit (pkgs) lib;
          nodejs = pkgs.nodejs_24;
          testSrc = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [
              runtimeFileset
              ./src
              ./scripts
              ./test
              ./docs
              ./AGENTS.md
            ];
          };
        in
        {
          test = pkgs.stdenvNoCC.mkDerivation {
            pname = "${pkgMeta.name}-test";
            version = pkgMeta.version;
            src = testSrc;

            nativeBuildInputs = [ nodejs ];
            dontBuild = true;

            doCheck = true;
            checkPhase = ''
              runHook preCheck
              node --test "test/**/*.test.ts"
              runHook postCheck
            '';

            installPhase = ''
              runHook preInstall
              touch "$out"
              runHook postInstall
            '';
          };
        }
      );

      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt);
    };
}
