# Called by trial/codex. Inspection never creates a trusted record.
require 'digest'
require 'find'
require 'open3'

def fingerprint(root)
  abort 'Unsafe Codex runtime path' unless File.realpath(root) == root &&
    File.file?(File.join(root, 'bin/codex')) && File.executable?(File.join(root, 'bin/codex'))
  tree = Digest::SHA256.new
  # Include nested tools, dotfiles, directory structure and permission changes.
  Find.find(root, ignore_error: false) do |path|
    entry = File.lstat(path)
    abort 'Unexpected Codex runtime entry' unless entry.directory? || entry.file?
    tree << path.delete_prefix(root) << "\0" << entry.mode.to_s << "\0"
    tree << Digest::SHA256.file(path).digest if entry.file?
  end
  "sha256:#{tree.hexdigest}"
end

# Keep the host stop flag outside the container. A new random name for every
# invocation prevents a delayed stop from targeting a later attempt.
def watch(docker, args)
  require 'securerandom'
  state = File.expand_path('../var/trial', __dir__)
  flag = File.join(state, 'STOP')
  approval = File.join(state, 'launch.json')
  expected = ENV['TRIAL_PROJECT_SHA256']
  interrupted = false
  %w[TERM INT HUP].each { |sig| Signal.trap(sig) { interrupted = true } }
  withdrawn = lambda do
    interrupted || File.exist?(flag) || File.symlink?(flag) ||
      (expected && (File.symlink?(approval) || !File.file?(approval) || Digest::SHA256.file(approval).hexdigest != expected))
  rescue SystemCallError
    true
  end
  abort 'Trial stopped before launch' if withdrawn.call
  name = 'trial-' + SecureRandom.hex(16)
  active = File.join(state, 'active-worker')
  begin
    File.open(active, 'wx', 0600) { |file| file.puts(name) }
  rescue Errno::EEXIST
    abort 'Worker still active or shutdown unconfirmed'
  end
  # The scheduler can SIGKILL its direct child. Keep Docker under a surviving supervisor.
  owner = Process.pid
  supervisor = fork
  if supervisor
    loop do
      if (result = Process.waitpid2(supervisor, Process::WNOHANG))
        exit(result.last.exitstatus || 1)
      end
      if interrupted
        Process.kill('TERM', supervisor)
        exit(Process.waitpid2(supervisor).last.exitstatus || 1)
      end
      sleep 0.1
    end
  end
  if withdrawn.call || Process.ppid != owner
    File.unlink(active)
    abort 'Trial stopped before launch'
  end
  pid = Process.spawn(docker, 'run', '--name', name, *args)
  stopped = false
  loop do
    stopped ||= withdrawn.call || Process.ppid != owner
    if (result = Process.waitpid2(pid, Process::WNOHANG))
      stopped ||= withdrawn.call || Process.ppid != owner
      if stopped || !result.last.success?
        # A disconnected Docker client can exit while the container is still running.
        names = nil
        10.times do
          names, _, status = Open3.capture3(docker, 'container', 'ls', '-a', '--filter', "name=^/#{name}$", '--format', '{{.Names}}')
          abort 'Docker shutdown unconfirmed' unless status.success?
          break if names.empty?
          system(docker, 'kill', name, in: File::NULL, out: File::NULL, err: File::NULL)
          sleep 0.25
        end
        abort 'Docker shutdown unconfirmed' unless names.empty?
      end
      File.unlink(active)
      abort 'Trial stopped during work' if stopped
      exit(result.last.exitstatus || 1)
    end
    # Withdrawal can race container creation. Retry only the stop while
    # this invocation is alive, even if the flag subsequently disappears.
    if stopped
      system(docker, 'kill', name, in: File::NULL, out: File::NULL, err: File::NULL)
    end
    sleep(stopped ? 0.25 : 0.1)
  end
end

begin
  watch(ARGV[1], ARGV.drop(2)) if ARGV.first == 'watch'
  mode, docker, runtime = ARGV
  abort 'Expected runtime inspection or verification' unless ARGV.length == 3 && %w[inspect verify].include?(mode)
  if mode == 'verify'
    pin = File.expand_path('../var/trial/runtime.pin', __dir__)
    abort 'Missing reviewed runtime.pin. See trial/portable/README.md' unless File.file?(pin)
    info = File.lstat(pin)
    abort 'Use a private, owner-only runtime.pin' unless info.file? && info.owned? && (info.mode & 0077).zero?
    approved = File.binread(pin)
  end
  id, _, status = Open3.capture3(docker, 'image', 'inspect', '--format', '{{.Id}}', 'node:20')
  id = id.chomp
  abort 'Cannot identify the local node:20 image' unless status.success? && id.match?(/\Asha256:[0-9a-f]{64}\z/)
  pair = "#{id} #{fingerprint(runtime)}"
  if mode == 'inspect'
    puts "candidate-v1 #{pair}"
  else
    abort 'Unreviewed or changed image or Codex runtime. Launch held.' unless approved == "reviewed-v1 #{pair}\n"
    puts id
  end
rescue SystemCallError
  abort 'Cannot inspect Docker or runtime files. Launch held.'
end
