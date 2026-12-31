# Private host records. The owner approves the plan and the exact launch separately.
# These checks catch drift. They do not protect against a hostile host account.
require 'digest'
require 'json'
require 'open3'
require 'date'
require_relative 'journey'

module TrialApproval
  module_function

  def read_file(path)
    abort "Missing or unsafe #{File.basename(path)}" unless File.file?(path) && !File.symlink?(path)
    File.read(path)
  end

  def decision(state, questions_only: false)
    record = JSON.parse(read_file(File.join(state, 'decision.json')), object_class: Journey::UniqueFields)
    abort 'Journey approval missing or withdrawn' unless record['status'] == 'approved' &&
      %w[journey revision source target approved_by approved_on].all? { |key| record[key].is_a?(String) && !record[key].strip.empty? }
    path = File.expand_path(record['source'], state)
    abort 'Approved plan missing or changed' unless File.file?(path) && File.realpath(path).start_with?(state + '/') &&
      Digest::SHA256.file(path).hexdigest == record['source_sha256']
    # Bind questions to the affected tickets. A new question on another
    # ticket must not invalidate an independent, already reviewed start.
    questions = record.delete('questions')
    abort 'Missing question list' unless questions.is_a?(Array)
    questions.each do |q|
      abort 'Incomplete question' unless q.is_a?(Hash) && q['id'].to_s.match?(/\AQ-[1-9]\d*\z/) &&
        q['question'].is_a?(String) && !q['question'].strip.empty? &&
        q['issues'].is_a?(Array) && !q['issues'].empty? && q['issues'].uniq == q['issues'] &&
        q['issues'].all? { |id| id.is_a?(String) && id.match?(/\A[A-Z][A-Z0-9_]*-[1-9]\d*\z/) }
      mapping = record['ticket_by_issue']
      abort 'Question refers to an unmapped ticket' unless mapping.is_a?(Hash) && q['issues'].all? { |id| mapping.key?(id) }
      asked = Date.iso8601(q.fetch('asked_on'))
      next unless q.key?('resolution')
      answer = q['resolution']
      abort "Incomplete resolution for #{q['id']}" unless answer.is_a?(Hash) &&
        %w[answer reason by on].all? { |key| answer[key].is_a?(String) && !answer[key].strip.empty? } &&
        Date.iso8601(answer['on']) >= asked
    end
    abort 'Duplicate question ID' unless questions.uniq { |q| q['id'] }.size == questions.size
    scope = record.slice('journey', 'revision', 'source_sha256', 'target', 'approved_by', 'approved_on', 'resume_once', 'task_by_issue')
    scope['tests'] = Journey.plan(state, record, path) unless questions_only
    # A continuation is bound to this launch, not to the evidence of every ticket.
    record.delete('resume_once')
    [scope.merge('decision_sha256' => Digest::SHA256.hexdigest(JSON.generate(record))), questions]
  rescue KeyError, ArgumentError, TypeError
    abort 'Invalid decision record or question date'
  end

  def ticket(row, blocker, questions)
    labels = row.fetch('labels')
    abort 'Cannot verify ticket scope or labels' unless
      row['id'].is_a?(String) && !row['id'].empty? && row['title'].is_a?(String) && !row['title'].strip.empty? &&
      row.key?('description') && (row['description'].nil? || row['description'].is_a?(String)) &&
      row.dig('team', 'id').is_a?(String) && labels.dig('pageInfo', 'hasNextPage') == false
    current = row.slice('id', 'title', 'description', 'priority', 'estimate')
    current['team'] = row.dig('team', 'id')
    current['labels'] = labels.fetch('nodes').map { |l| [l.fetch('id'), l.fetch('name')] }.sort
    current['requires'] = blocker && blocker.fetch('identifier')
    if blocker
      abort 'Missing prerequisite identity' unless blocker['id'].is_a?(String) && !blocker['id'].strip.empty? &&
        blocker['title'].is_a?(String) && !blocker['title'].strip.empty? && blocker.key?('description') &&
        (blocker['description'].nil? || blocker['description'].is_a?(String))
      current['predecessor'] = blocker.slice('id', 'identifier', 'title', 'description')
    end
    relevant = questions.select { |q| q['issues'].include?(row.fetch('identifier')) }
    relevant.each do |q|
      abort "Waiting for #{q['id']} on #{row['identifier']}: #{q['question']}" unless q['resolution']
    end
    current['decisions'] = relevant unless relevant.empty?
    current
  end

  # A trusted host verifier retains the exact report outside the checkout.
  # Neither the ticket nor the report gets to choose the required checks.
  def release_report(state, project, issue, name, predecessor, scope, questions, commit: nil)
    rule = project.fetch('dependencies')[issue]
    abort 'Missing prerequisite rule' unless rule && rule['requires'] == name
    abort 'Prerequisite commit changed' if commit && rule['verified_commit'] != commit
    expected = rule['proof']
    abort 'Missing prerequisite proof' unless expected.is_a?(Hash) &&
      expected.keys.sort == %w[base_commit checker_sha256 checks report_sha256 run_id] &&
      expected['base_commit'].is_a?(String) && expected['base_commit'].match?(/\A[0-9a-f]{40}\z/) &&
      expected['run_id'].is_a?(String) && expected['run_id'].match?(/\A[a-zA-Z0-9_-]{1,100}\z/) &&
      %w[checker_sha256 report_sha256].all? { |key| /\A[0-9a-f]{64}\z/ === expected[key] }
    checks = expected['checks']
    abort 'Invalid required checks' unless checks.is_a?(Array) && !checks.empty? && checks.uniq == checks &&
      checks.all? { |key| key.is_a?(String) && !key.strip.empty? }
    planned = Journey.ticket_checks(scope, name).map { |c| c.fetch('id') }
    abort 'Prerequisite evidence must match the planned checks and verifier' unless
      checks.sort == planned.sort && expected['checker_sha256'] == scope.dig('tests', 'checker_sha256')
    answers = questions.select { |q| q['issues'].include?(name) }
    abort 'Unresolved prerequisite question' unless answers.all? { |q| q['resolution'] }
    path = File.join(state, "#{name}.verified.json")
    bytes = read_file(path)
    abort 'Prerequisite evidence changed' unless Digest::SHA256.hexdigest(bytes) == expected['report_sha256']
    required = expected.slice('base_commit', 'checker_sha256', 'run_id').merge(
      'format' => 'trial.v1', 'project' => project.fetch('id'), 'ticket' => predecessor,
      'plan' => scope.slice('journey', 'revision', 'source_sha256', 'target'), 'decisions' => answers,
      'commit' => rule.fetch('verified_commit'), 'checks' => checks.to_h { |key| [key, 'pass'] })
    report = JSON.parse(bytes)
    abort 'Invalid prerequisite evidence' unless report == required && JSON.generate(report) + "\n" == bytes
    env = { 'PATH' => '/usr/bin:/bin', 'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => '/dev/null',
            'GIT_NO_REPLACE_OBJECTS' => '1' }
    seed = File.join(state, 'seed')
    abort 'Prerequisite base is outside the verified history' unless File.realpath(seed) == seed &&
      expected['base_commit'] != rule['verified_commit'] &&
      system(env, '/usr/bin/git', '-C', seed, 'merge-base', '--is-ancestor', expected['base_commit'],
             rule['verified_commit'], unsetenv_others: true, out: File::NULL, err: File::NULL)
    expected
  rescue JSON::ParserError
    abort 'Invalid prerequisite evidence'
  end

  # Use the same planned link and exact-commit check at dispatch and assembly.
  def checked_parent(state, project, scope, questions, child)
    tests = scope.fetch('tests')
    ids = tests.fetch('ticket_by_issue')
    issue = child.fetch('issue')
    parents = tests.fetch('requires').fetch(ids.fetch(issue))
    if parents.empty?
      abort 'Unexpected prerequisite run' if child.key?('predecessor_run')
      return
    end
    abort 'Invalid prerequisite chain' unless parents.size == 1 && (name = ids.key(parents.first))
    parent = yield(name)
    abort 'Prerequisite run changed' unless child['predecessor_run'] == parent.fetch('run_id')
    earlier = release_report(state, project, issue, name, parent.fetch('ticket'),
                             scope, questions, commit: child.fetch('base'))
    abort 'Prerequisite base changed' unless parent.fetch('base') == earlier.fetch('base_commit')
    parent
  end

  def proof(state, project, issue, ticket, scope, questions)
    name = ticket.fetch('requires')
    predecessor = ticket.fetch('predecessor')
    expected = release_report(state, project, issue, name, predecessor, scope, questions)
    latest = Journey.receipt(state, scope, questions, name)
    seed = File.join(state, 'seed')
    abort 'Prerequisite checkout differs from the verified work' unless
      latest['ticket'] == predecessor && latest['base'] == expected['base_commit'] &&
      latest['product_sha256'] == Journey.fingerprint(Journey.files(seed))
    seen = {}
    current = latest
    while current
      id = current.fetch('issue')
      abort 'Invalid prerequisite chain' if seen[id]
      seen[id] = true
      Journey.check_completed_run(state, current, allow_retained: true)
      current = checked_parent(state, project, scope, questions, current) do |parent|
        Journey.receipt(state, scope, questions, parent)
      end
    end
    expected.merge('verified_run' => latest.fetch('run_id'))
  end

  def develop_commit(state, directory)
    path = File.expand_path(directory, state)
    git_dir = File.join(path, '.git')
    abort 'Missing or unsafe approved target or seed' unless File.directory?(git_dir) &&
      !File.symlink?(git_dir) && File.realpath(path).start_with?(File.realpath(state) + '/')
    env = { 'PATH' => '/usr/bin:/bin', 'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => '/dev/null',
            'GIT_NO_REPLACE_OBJECTS' => '1' }
    commit, _, result = Open3.capture3(env, '/usr/bin/git', '-C', path, 'rev-parse', '--verify',
                                      'refs/heads/develop^{commit}', unsetenv_others: true)
    abort 'Missing starting commit on develop in approved target or seed' unless result.success?
    commit.strip
  end

  # A single reviewed task remains valid. Only product work can share a builder.
  def builder_task(value)
    return value unless value.is_a?(Array)
    order = %w[permissions_or_data_integrity cross_path_change routine_implementation]
    return nil unless value.size >= 2 && value.uniq == value && (value - order).empty?
    order.find { |task| value.include?(task) }
  end

  def snapshot(state, scope, fingerprint, task, model, effort, selected, finished: nil)
    tasks = scope['task_by_issue']
    abort 'Launch inputs changed or missing approved task for ticket' unless tasks.is_a?(Hash) &&
      selected.keys.all? { |id| builder_task(tasks[id]) == task }
    abort 'Use a separate verifier outside the builder login' if task == 'independent_verification'
    if scope.key?('resume_once') && finished
      scope = scope.merge('resume_conversation' => finished.fetch('resume_conversation'))
    elsif scope.key?('resume_once')
      issue = scope['resume_once']
      abort 'Resume requires one answered ticket' unless selected.keys == [issue] && selected[issue]['decisions']&.any?
      root = File.join(state, 'control/workspaces')
      folder = File.join(root, issue, '.opensymphony')
      abort 'Missing or unsafe conversation folder' unless File.directory?(folder) && File.realpath(folder) == folder
      conversation = JSON.parse(read_file(File.join(folder, 'conversation.json')))
      history = JSON.parse(read_file(File.join(root, '.opensymphony-orchestrator-state.json')))
      uid = selected.fetch(issue).fetch('id')
      entry = history.dig('dispatch', uid)
      session = conversation['conversation_id']
      abort 'Resume requires one prior run in the same conversation' unless
        conversation.values_at('issue_id', 'identifier', 'last_prompt_kind') == [uid, issue, 'full'] &&
        session.is_a?(String) && !session.empty? && entry&.dig('usage', 'model_runs') == 1 &&
        entry.fetch('conversation_counters', {}).keys == [session]
      scope = scope.merge('resume_conversation' => session)
    end
    commit = develop_commit(state, 'seed')
    target = scope.fetch('target')
    abort 'Seed does not match approved target' unless target == 'seed' || develop_commit(state, target) == commit
    files = %w[WORKFLOW.md config.yaml model-policy.yaml ready.graphql mac approval.rb codex runtime.rb journey.rb check-plan.mjs]
    controls = files.map { |name| [name, Digest::SHA256.hexdigest(read_file(File.join(__dir__, name)))] }.to_h
    controls['runtime.pin'] = Digest::SHA256.hexdigest(read_file(File.join(state, 'runtime.pin')))
    launch = scope.merge('project_sha256' => fingerprint, 'task' => task, 'model' => model, 'effort' => effort,
                         'controls' => controls, 'seed_commit' => commit, 'tickets' => selected.sort.to_h)
    check_brief(state, launch, scope['resume_once']) if scope.key?('resume_once')
    launch
  end

  # A continuation only delivers answers. The first prompt stays in the conversation.
  def check_brief(state, launch, issue, first: false)
    path = File.join(state, "first-#{issue}.json")
    ticket = launch.fetch('tickets').fetch(issue).dup
    answers = ticket.delete('decisions') || []
    brief = launch.slice('journey', 'revision', 'source_sha256', 'target', 'tests', 'project_sha256',
                         'task', 'model', 'effort', 'controls', 'seed_commit').merge('ticket' => ticket)
    if first && !File.exist?(path)
      File.open(path, 'wx', 0600) do |file|
        file.write(JSON.generate(brief.merge('answers' => answers)))
        file.fsync
      end
    end
    original = JSON.parse(read_file(path), object_class: Journey::UniqueFields)
    prior = original.fetch('answers')
    abort 'Ticket differs from original brief' unless original == brief.merge('answers' => prior) &&
      (first ? prior == answers : (prior - answers).empty?)
  end

  def authorised(state)
    bytes = read_file(File.join(state, 'launch.json'))
    record = JSON.parse(bytes, object_class: Journey::UniqueFields)
    abort 'Launch approval missing or withdrawn' unless record.delete('authorised') == true
    [record, Digest::SHA256.hexdigest(bytes)]
  end

  # A resumed conversation gets continuation guidance, not the new full
  # prompt. Give it only its reviewed answers, never the host decision file.
  def answer_file(state, issue, launch_sha, ticket)
    return unless ticket.key?('decisions')
    answers = ticket.fetch('decisions').to_h do |q|
      [q.fetch('id'), q.slice('question').merge(q.fetch('resolution').slice('answer', 'reason'))]
    end
    directory = File.join(state, 'answers')
    Dir.mkdir(directory, 0700) unless File.exist?(directory)
    abort 'Unsafe decision folder' unless File.directory?(directory) && !File.symlink?(directory) &&
      File.stat(directory).owned? && (File.stat(directory).mode & 0077).zero?
    path = File.join(directory, "#{issue}-#{launch_sha}.json")
    bytes = JSON.generate(answers)
    unless File.exist?(path)
      File.open(path, 'wx', 0600) { |file| file.write(bytes) }
      File.chmod(0444, path)
    end
    abort 'Changed decision file' unless read_file(path).b == bytes.b
    path
  end

  # Use only the reviewed ticket text in the prompt, even if a different snapshot
  # was polled between the first and last Linear checks. Escape Liquid delimiters.
  def workflow(template, launch)
    selected = launch.fetch('tickets')
    if launch['resume_once']
      abort 'Unexpected resume scope' unless selected.keys == [launch['resume_once']] &&
        template.scan(/^  max_runs_per_issue: 1$/).size == 1
      template = template.sub(/^  max_runs_per_issue: 1$/, '  max_runs_per_issue: 2')
    end
    marker = "Ticket {{ issue.identifier }} — {{ issue.title }}\n{% if issue.description %}{{ issue.description }}{% endif %}"
    abort 'Unexpected trial prompt' unless template.scan(marker).size == 1
    text = selected.sort.map do |id, issue|
      ticket = launch.fetch('tests').fetch('ticket_by_issue').fetch(id)
      body = "Ticket #{id} — #{issue.fetch('title')}\n"
      body << "Plan reference · #{launch.fetch('journey')} · draft #{launch.fetch('revision')} · #{ticket}\n"
      body << "Plan SHA-256 · #{launch.fetch('source_sha256')}\n"
      body << "Starting commit · #{launch.fetch('seed_commit')}\n"
      body << "Requires verified work from #{issue['requires']}.\n" if issue['requires']
      body << "Check the starting commit before editing. Stop if it differs.\n\n#{issue.fetch('description')}"
      issue.fetch('planned_checks').each do |check|
        body << "\n#{check.fetch('level')} #{check.fetch('id')} · #{check.fetch('action')} → #{check.fetch('expected')}"
      end
      issue.fetch('decisions', []).each do |q|
        answer = q.fetch('resolution')
        body << "\n\n#{q['id']} · #{q['question']}\n#{answer['answer']}\nReason: #{answer['reason']}"
      end
      "{% if issue.identifier == '#{id}' %}" + body.gsub('{') { '{{ "{" }}' } + '{% endif %}'
    end.join
    template.sub(marker) { text }
  end
end
