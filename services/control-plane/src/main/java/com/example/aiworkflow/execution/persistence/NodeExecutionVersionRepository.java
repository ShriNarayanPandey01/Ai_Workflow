package com.example.aiworkflow.execution.persistence;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface NodeExecutionVersionRepository extends JpaRepository<NodeExecutionVersionEntity, UUID> {

    List<NodeExecutionVersionEntity> findByExecutionIdAndNodeIdOrderByVersionAsc(UUID executionId, UUID nodeId);

    Optional<NodeExecutionVersionEntity> findByExecutionIdAndNodeIdAndVersion(
            UUID executionId, UUID nodeId, int version);
}
