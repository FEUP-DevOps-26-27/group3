{
  description = "API test environment";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }: let
    systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
    forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
  in {
    devShells = forAllSystems (pkgs: {
      default = pkgs.mkShell {
        packages = with pkgs; [ bash coreutils curl jq openssh ];
        shellHook = ''
          groupo3_forwards=()
          for groupo3_port in 3000 9090; do
            if (echo > /dev/tcp/127.0.0.1/$groupo3_port) 2>/dev/null; then
              echo "Port $groupo3_port is already in use; leaving its existing listener untouched."
            else
              groupo3_forwards+=(-L "$groupo3_port:127.0.0.1:$groupo3_port")
            fi
          done
          if [ "''${#groupo3_forwards[@]}" -gt 0 ]; then
            groupo3_socket_dir=$(mktemp -d "''${TMPDIR:-/tmp}/groupo3-ssh.XXXXXX")
            groupo3_socket="$groupo3_socket_dir/control"
            groupo3_key="''${GROUP3_SSH_KEY:-$HOME/.ssh/group3_deploy}"
            if ssh -M -S "$groupo3_socket" -f -N \
              -o BatchMode=yes -o ExitOnForwardFailure=yes -o ConnectTimeout=10 \
              -i "$groupo3_key" "''${groupo3_forwards[@]}" ec2-user@13.53.98.231; then
              echo "SSH forwarding started for available ports."
              trap 'ssh -S "$groupo3_socket" -O exit ec2-user@13.53.98.231 >/dev/null 2>&1; rm -rf -- "$groupo3_socket_dir"' EXIT
            else
              rm -rf -- "$groupo3_socket_dir"
              echo "SSH tunnel failed. Check your key, SSH access, and local ports." >&2
            fi
          fi
          echo "Grafana: http://localhost:3000; Prometheus: http://localhost:9090"
          groupo3_demo_root="$PWD"
          if [ ! -f "$groupo3_demo_root/demo/overview.sh" ]; then
            groupo3_repo_root=$(git rev-parse --show-toplevel 2>/dev/null || true)
            if [ -f "$groupo3_repo_root/demo/demo/overview.sh" ]; then
              groupo3_demo_root="$groupo3_repo_root/demo"
            fi
          fi

          demo-live() { "$groupo3_demo_root/live.sh" "$@"; }
          demo-overview() { "$groupo3_demo_root/demo/overview.sh" "$@"; }
          demo-health() { "$groupo3_demo_root/demo/health.sh" "$@"; }
          demo-events() { "$groupo3_demo_root/demo/events.sh" "$@"; }
          demo-grafana() { "$groupo3_demo_root/demo/grafana.sh" "$@"; }
          demo-locking() { "$groupo3_demo_root/demo/locking.sh" "$@"; }
          demo-purchase() { "$groupo3_demo_root/demo/purchase.sh" "$@"; }
          demo-scenarios() { "$groupo3_demo_root/demo/scenarios.sh" "$@"; }
          export groupo3_demo_root
          export -f demo-live demo-overview demo-health demo-events demo-grafana demo-locking demo-purchase demo-scenarios
          echo "Demo commands: demo-live, demo-overview, demo-health, demo-events, demo-grafana"
          echo "               demo-locking, demo-purchase"
        '';
      };
    });
  };
}
